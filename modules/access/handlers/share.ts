// Folders and sharing (ARCH 4.12, spec 2.4 and 4.9): one mechanism for every list of things.
// A folder is a resource of type folder; an item placed in it takes the folder as its parent, so the grants on the folder reach the item
// through the ancestry walk authorize already does. Nothing is copied. Moving an item out restores its previous parent, which removes the
// inherited access. my_access (the synced entity access_view) is rebuilt from authorize's own inputs, so the three sections, the counts and the
// share sheet agree with authorize row by row (property test: tests/share.property.test.ts).
// Project roles reuse the 0.6 idea in kernel/gateway/project-members.js@dbd2dfb: a team role is a grant tagged with source 'project:<id>' and
// removing the member revokes by source. Role to level: Lead manage, Member edit, Reviewer view, Guest view (spec 2.4).
// Path mapping: this packet owns handlers/share.ts; the capability table in handlers/index.ts is wired to these functions (one edit, no logic).
import { THROUGH_AGENT } from "../../../lib/through-agent.ts";
import { closedOnShelves } from "./closed-shelves.ts";
import { checkSpaceGiven } from "./places.ts";
import { leaving } from "../../../host/src/seams/answer-kept.ts";
import { loopTurn, loopYield } from "../../../lib/loop-budget.ts";
import { rawDbOf } from "../../../host/src/ctx/db.ts";
import {
  NeedFullStore,
  TRASH_KEY,
  asReader,
  changedGrants,
  isReader,
  isTrashed,
  keepWarm,
  mapChangesSince,
  mapVersion,
  peekWarm,
  stampNow,
} from "../projections.ts";
import { MADE_FOR_PERSON_NOT, authorize, evalExpr, mayShareWithEveryone } from "../../../kernel/src/authorize/index.ts";
import type { AccessSnapshot } from "../../../kernel/src/authorize/index.ts";
import { ladderFor, levelIncludes } from "../../../packages/contracts/src/levels.ts";
import type { ResourceType } from "../../../packages/contracts/src/types.ts";
import type {
  AccessCtx,
  AccessStore,
  Cond,
  Db,
  GrantRec,
  Level,
  Ref,
  ResourceRec,
  ResourceRef,
  SubjectRef,
} from "../projections.ts";
import {
  agentLevel,
  CURSOR_KEY,
  hasRoleGrants,
  changed,
  clearMadeBy,
  EVERYONE,
  fnv,
  grantView,
  isExpr,
  isPrivateAgent,
  labelRank,
  nid,
  page,
  pkey,
  raise,
  storeOf,
  primeStore,
  changedResources,
  decisionSnapshot,
} from "../projections.ts";
import { isHostOwnService, isHostService, isOwnPress, isSystemCall, isTrustedService } from "../../../lib/trust.ts";
import { canonical } from "../../../lib/canonical.ts";
import { tvService } from "../../../lib/tv-service.ts";
import { turns } from "../../../lib/yield-loop.ts";

export type Via = "owner" | "grant" | "folder" | "space";
export type Section = "personal" | "shared" | "space" | "starred" | "following";

export interface FolderRec {
  id: string;
  type: string;
  name: string;
  parentId: string | null;
  scope: "personal" | "space";
  owner: string;
  createdAt: number;
}
export interface AccessRow {
  person: string;
  type: string;
  id: string;
  level: Level;
  via: Via;
}

/** Starred and Following belong to the spaces module. The host may hand the marks in; without them both lists are empty. */
export interface ShareCtx extends AccessCtx {
  marks?: (person: string, type: string) => { starred: ReadonlySet<string>; following: ReadonlySet<string> };
  /** each of these people may do this, on their own grants (the kernel's answer, roles included) */
  mayAll?: (people: string[], action: { perm: string | null; level: "view" | "use" }, resource: { type: string; id: string }) => boolean;
  /** why this may not leave for that folder: it belongs to a closed project (contracts ctx.ts) */
  staysPut?: (id: string, to: string) => string | null;
  /** set by the share and unshare rules on themselves, never by a caller */
  asksToShare?: boolean;
}

/** Project team roles write grants through access.share with source 'project:<id>' (spec 2.4). */
export const PROJECT_LEVELS: Readonly<Record<"lead" | "member" | "reviewer" | "guest", Level>> = Object.freeze({
  lead: "manage",
  member: "edit",
  reviewer: "view",
  guest: "view",
});

const SPACE_FOLDER_SOURCE = "space-folder:";
const LINK_DEFAULT_MS = 30 * 24 * 60 * 60 * 1000;
const LINK_MAX_MS = 90 * 24 * 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{8,128}$/;
const PERSON_KINDS = new Set(["person", "agent", "actor", "service"]);

type Info = NonNullable<ReturnType<AccessSnapshot["info"]>>;
type GRec = NonNullable<ReturnType<AccessSnapshot["grantsOn"]>>[number];

// ---- the share store: folders, placement, previous parents and the my_access cache --------------------------------

export class ShareStore {
  folders = new Map<string, FolderRec>();
  /** `type:id` of an item -> the folder it sits in */
  placement = new Map<string, string>();
  /** `type:id` of an item -> the parent it had before it was placed (restored on unplace) */
  prev = new Map<string, string | null>();
  /** `person\ntype\nid` -> the cached row */
  access = new Map<string, AccessRow>();
  /** the access epoch the cache was built for */
  fresh = -1;
  /** the first moment a grant expires or a window opens or closes; the cache is stale from then on */
  until = Infinity;
  idem = new Map<string, unknown>();
  /** The objects whose rows must be worked out again before this cache is current (what the access tables did since it was built): taken from the kept copy by `shareOf`, worked off by `ensureFresh` or `commit`. */
  pending: string[] = [];
  /** The people whose rows must be worked out again, over every resource, before this cache is current (a role given, a group joined, a person added or suspended): worked off like `pending`. */
  pendingWho: string[] = [];
  /** `access` by resource: which cached rows each resource has, built when first needed and kept in step by `setRow` and `dropRow`. */
  byRes: Map<string, Set<string>> | null = null;
  /** The kept copy this state was taken from (its store, epoch and base), so a writer that changes only a few resources brings the base up to date for those instead of copying every resource again (publish). */
  from: { store: AccessStore; epoch: number; base: Base } | null = null;
}

const SHARES = new WeakMap<Db, ShareStore>();
const pk = (type: string, id: string): string => `${type}:${id}`;
const ak = (person: string, type: string, id: string): string => `${person}\n${type}\n${id}`;

export function dropShare(db: Db): void {
  SHARES.delete(db);
}

function tryAll(db: Db, sql: string): Record<string, unknown>[] {
  try {
    return db.all(sql) as Record<string, unknown>[];
  } catch {
    return [];
  }
}

/**
 * The share state a reader built, kept between calls. ctx.db is a new handle on every call, so SHARES never hits across calls and every call that read my_access rebuilt all of it
 * (45,000 resources: 0.7 to 6 s a call, on the one thread everything shares). A reader keeps what it built, keyed on the daemon database itself (host/src/ctx/db.ts rawDbOf) and on the
 * kept copy of the access rows and of the share state: it is trusted while the counters of access_local_my_state (rows of my_access, rows of the folder tables) stand where they stood when it was
 * published, so nothing but this keep has written the rows or the folders since. What the access tables did since is found by comparing the kept copy of the store's maps with the store the call
 * loaded (a record is replaced, never changed), and the objects named by a changed grant or resource, with everything under them, are evaluated again (`rebuild` with roots). A change it cannot scope
 * (a role, a group, a person, a policy, a grant on nothing it knows) is a full rebuild. A reader reuses and publishes the copy. A writer takes it over (nobody else holds it while it is changed),
 * and publishes it again only when its change is committed: a call that fails leaves no copy, and a change rolled back with its transaction rolls the counters back with it, so the copy is refused.
 */
interface Base {
  resources: Map<string, ResourceRec>;
  grants: Map<string, GrantRec>;
  /** everything else the store holds but what is each person's own, as text: small, and compared whole */
  rest: string;
  /** each person's own state (the person, the roles given to them, the groups they are in), as text: a difference names the person whose rows must be worked out again */
  people: Map<string, string>;
  /** The sealed map of resources this base was copied from and its version then: while the store still holds that very map, only the keys it changed since are compared (undefined when the base is not a copy of one). */
  resMap?: object;
  resVersion?: number;
}
interface Kept {
  /** the store the copy was built from and its epoch: the same store at the same epoch has changed nothing, so nothing is compared */
  store: AccessStore;
  epoch: number;
  ss: ShareStore;
  base: Base;
  /** the counters of access_local_my_state when this copy was published: a row of my_access or of the folder tables written by anyone since makes it untrustworthy */
  rows: number;
  folders: number;
  /** The write counter of the access tables (migrations/0006) when this copy was published: while it stands, no access row was written since, so any store of this database holds what the copy was built from. */
  stamp: number | null;
}
const KEPT = new WeakMap<object, Kept>();
const stateOf = (db: Db): { rows: number; folders: number } | null => {
  const r = tryAll(db, `SELECT "rows", "folders" FROM access_local_my_state WHERE "id" = 1`)[0];
  return r ? { rows: Number(r["rows"]), folders: Number(r["folders"]) } : null;
};
export const shareKept = {
  hits: 0,
  built: 0,
  incremental: 0,
  sliced: 0,
  discarded: 0,
  settleSkips: 0,
  /** primeShare read the my_access rows and the tables moved meanwhile, so it read them again */
  primeMoved: 0,
  stampShared: 0,
  logCompared: 0,
  baseReused: 0,
  baseCopied: 0,
  copyNoFrom: 0,
  copyOtherMap: 0,
  copyNoLog: 0,
};

/** What the store holds besides resources and grants, as text that does not depend on the order things were put in (a store built by events and one loaded from the tables hold the same things in different orders). */
function restOf(store: AccessStore): string {
  const sorted = <K, V>(m: Iterable<[K, V]>): [K, V][] =>
    [...m].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0));
  const person = (id: string): boolean => store.principals.get(id)?.kind === "person";
  return canonical([
    [...store.catalogue].sort(),
    sorted(store.roles),
    sorted(store.roleChanges),
    // a group without the people in it (who is in it is each person's own state, see peopleOf)
    sorted([...store.groups].map(([k, g]) => [k, { ...g, members: g.members.filter((m) => !person(m.id)) }] as const)),
    sorted([...store.principals].filter(([, p]) => p.kind !== "person")),
    sorted(store.policies),
    sorted(store.actors),
    sorted([...store.assignments].filter(([holder]) => !person(holder))),
    sorted([...store.fieldLabels].filter(([k]) => k !== CURSOR_KEY)),
  ]);
}

/** What belongs to each person alone: their record, the roles given to them, the groups they are in. A change to one of these changes that person's rows and nobody else's. */
function peopleOf(store: AccessStore): Map<string, string> {
  const inGroups = new Map<string, string[]>();
  for (const g of store.groups.values())
    for (const m of g.members) {
      const l = inGroups.get(m.id) ?? [];
      l.push(g.id);
      inGroups.set(m.id, l);
    }
  const out = new Map<string, string>();
  for (const p of store.principals.values()) {
    if (p.kind !== "person") continue;
    out.set(p.id, canonical([p, [...(store.assignments.get(p.id) ?? [])].sort(), (inGroups.get(p.id) ?? []).sort()]));
  }
  // a holder or a member that is no principal of kind person yet still is somebody's: it is named by its id
  return out;
}
/** The same resource, field by field (a store loaded again holds new objects for the same rows). */
function sameResource(a: ResourceRec, b: ResourceRec): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.type !== b.type ||
    a.parentId !== b.parentId ||
    a.label !== b.label ||
    a.ownerId !== b.ownerId ||
    a.holds !== b.holds
  )
    return false;
  if (a.row === b.row) return true;
  if (!a.row || !b.row) return false;
  // the Trash mark (projections.ts TRASH_KEY) is not part of who may see a thing, so a resource that only gained or lost it needs none of its rows worked out again
  let na = 0,
    nb = 0;
  for (const k in a.row) if (k !== TRASH_KEY) na++;
  for (const k in b.row) if (k !== TRASH_KEY) nb++;
  if (na !== nb) return false;
  // one value at a time, by identity first: a row of plain values is compared without writing it out as text
  for (const k in a.row) {
    if (k === TRASH_KEY) continue;
    const x = a.row[k],
      y = b.row[k];
    if (x !== y && (typeof x !== "object" || typeof y !== "object" || canonical(x) !== canonical(y))) return false;
  }
  return true;
}
const sameGrant = (a: GrantRec, b: GrantRec): boolean => a === b || canonical(a) === canonical(b);
const baseOf = (store: AccessStore): Base => {
  const resVersion = mapVersion(store.resources);
  return {
    resources: new Map(store.resources),
    grants: new Map(store.grants),
    rest: restOf(store),
    people: peopleOf(store),
    ...(resVersion !== undefined ? { resMap: store.resources, resVersion } : {}),
  };
};

/**
 * The copy of the resources a call publishes, made from the copy it started from instead of from the whole map: when `store` holds the very sealed map that copy was taken from (a grant writer's view shares
 * the sync's map) only the keys the map changed since (its log) are brought up to date, and when none did the copy is the same. Null where that cannot be said (another map, a plain map, a log that no
 * longer reaches back): the caller copies the whole map. The grants, the rest and the people are always worked out again from the store. The copy's owner is this call (the writer took it from the kept copy
 * and nobody else holds it), so it is changed in place.
 */
function bringUp(was: Base, store: AccessStore): Base | null {
  if (was.resMap !== store.resources || was.resVersion === undefined) return null;
  const now = mapVersion(store.resources);
  if (now === undefined) return null;
  const log = now === was.resVersion ? [] : mapChangesSince(store.resources, was.resVersion);
  if (!log) return null;
  // everything that can throw is worked out before the copy is touched, so a failure leaves the copy as it was
  const out: Base = {
    resources: was.resources,
    grants: new Map(store.grants),
    rest: restOf(store),
    people: peopleOf(store),
    resMap: store.resources,
    resVersion: now,
  };
  for (const id of new Set(log)) {
    const r = store.resources.get(id);
    if (r) was.resources.set(id, r);
    else was.resources.delete(id);
  }
  return out;
}

/** The objects whose rows must be worked out again since `base`, or null when the change is not one it can scope (then everything is). */
export function changedRoots(base: Base, store: AccessStore): { roots: string[]; who: string[] } | null {
  if (restOf(store) !== base.rest) return null;
  const now = peopleOf(store);
  // the people whose own state differs, or who are new or gone: their rows are worked out again over every resource, and nobody else's are
  const who: string[] = [];
  for (const [id, text] of now) if (base.people.get(id) !== text) who.push(id);
  for (const id of base.people.keys()) if (!now.has(id)) who.push(id);
  const roots = new Set<string>();
  // the same sealed map the base was copied from: its change log names the keys that differ, and the other thirty thousand are not looked at
  const log =
    base.resMap === store.resources && base.resVersion !== undefined
      ? mapChangesSince(store.resources, base.resVersion)
      : null;
  if (log) {
    shareKept.logCompared++;
    for (const id of new Set(log)) {
      const was = base.resources.get(id);
      const r = store.resources.get(id);
      if (!was && !r) continue;
      if (!was || !r || !sameResource(was, r)) roots.add(id);
    }
  } else {
    for (const [id, r] of store.resources) {
      const was = base.resources.get(id);
      if (!was || !sameResource(was, r)) roots.add(id);
    }
    for (const id of base.resources.keys()) if (!store.resources.has(id)) roots.add(id);
  }
  const grantAt = (g: GrantRec): boolean => {
    const where = g.resource?.id;
    if (typeof where !== "string" || where === "" || where === "*") return false; // a grant on a whole type
    if (!store.resources.has(where) && !base.resources.has(where)) return false; // on nothing it knows
    roots.add(where);
    return true;
  };
  for (const [id, g] of store.grants) {
    const was = base.grants.get(id);
    if (was && sameGrant(was, g)) continue;
    if (!grantAt(g) || (was && !grantAt(was))) return null;
  }
  for (const [id, g] of base.grants) if (!store.grants.has(id) && !grantAt(g)) return null;
  return { roots: [...roots], who };
}

/** The my_access rows as the cache holds them (read in pages by primeShare, or whole by loadShare). */
function addAccessRows(ss: ShareStore, rows: readonly Record<string, unknown>[]): void {
  for (const a of rows) {
    const row: AccessRow = {
      person: String(a.person),
      type: String(a.resourceType),
      id: String(a.resourceId),
      level: a.level as Level,
      via: a.via as Via,
    };
    const key = ak(row.person, row.type, row.id);
    ss.access.set(key, row);
    if (ss.byRes) {
      // the index by resource is kept in step as the rows come in (primeShare asks for it), so it is not built in one stretch afterwards
      const keys = ss.byRes.get(row.id) ?? new Set<string>();
      keys.add(key);
      ss.byRes.set(row.id, keys);
    }
  }
}

/** The share state as the tables hold it: folders, placement, and the my_access rows (`mine`: the my_access rows already read, in pages, by primeShare). */
function loadShare(ctx: AccessCtx, mine?: Record<string, unknown>[]): ShareStore {
  const ss = new ShareStore();
  for (const f of tryAll(ctx.db, "SELECT * FROM access_folders")) {
    ss.folders.set(String(f.id), {
      id: String(f.id),
      type: String(f.resourceType),
      name: String(f.name),
      parentId: f.parentId == null ? null : String(f.parentId),
      scope: f.scope === "space" ? "space" : "personal",
      owner: String(f.owner),
      createdAt: Number(f.createdAt),
    });
  }
  for (const p of tryAll(ctx.db, "SELECT * FROM access_placement"))
    ss.placement.set(pk(String(p.resourceType), String(p.resourceId)), String(p.folderId));
  for (const p of tryAll(ctx.db, "SELECT * FROM access_placement_prev"))
    ss.prev.set(pk(String(p.resourceType), String(p.resourceId)), p.prevParent == null ? null : String(p.prevParent));
  addAccessRows(ss, mine ?? tryAll(ctx.db, "SELECT * FROM access_my_access"));
  return ss;
}

export function shareOf(ctx: AccessCtx): ShareStore {
  const hit = SHARES.get(ctx.db);
  if (hit) return hit;
  const raw = rawDbOf(ctx.db);
  if (raw) {
    const reader = isReader(ctx);
    const kept = KEPT.get(raw);
    const st = kept ? stateOf(ctx.db) : null;
    if (kept && st && st.rows === kept.rows && st.folders === kept.folders && kept.ss.fresh >= 0) {
      const store = storeOf(ctx);
      const changes =
        ctx.now() >= kept.ss.until
          ? null
          : kept.store === store && kept.epoch === store.epoch
            ? { roots: [], who: [] }
            : kept.stamp !== null && stampNow(ctx.db) === kept.stamp
              ? (shareKept.stampShared++, { roots: [], who: [] }) // another store of the same tables (the sync's view, a writer's): nothing was written since, so nothing differs, and every resource is not compared to find that out
              : changedRoots(kept.base, store);
      if (changes) {
        if (!reader) KEPT.delete(raw);
        const ss = kept.ss;
        ss.from = { store: kept.store, epoch: kept.epoch, base: kept.base };
        ss.pending = changes.roots;
        ss.pendingWho = changes.who;
        ss.fresh = store.epoch;
        ss.idem = new Map(); // what a call remembered of its own idempotency keys is that call's, not the next call's
        if (!changes.roots.length && !changes.who.length) shareKept.hits++;
        SHARES.set(ctx.db, ss);
        return ss;
      }
    }
    if (!reader) KEPT.delete(raw);
  }
  storeOf(ctx);
  const primed = raw ? PRIMED.get(raw) : undefined;
  if (raw) PRIMED.delete(raw);
  const now = primed ? stateOf(ctx.db) : null;
  const ss = primed && now && now.rows === primed.rows && now.folders === primed.folders ? primed.ss : loadShare(ctx);
  SHARES.set(ctx.db, ss);
  return ss;
}

/** A share state read ahead in pages by primeShare, with the counters it was read at: used by the next shareOf only while the tables stand where they did. */
const PRIMED = new WeakMap<object, { ss: ShareStore; rows: number; folders: number }>();
/**
 * Reads the my_access rows in pages with a turn of the event loop between them (one read of every row held the loop for 90 ms on a Space of 38,000 records), before the first call that needs them.
 * Nothing is kept unless the counters of the tables did not move while it read.
 */
export async function primeShare(ctx: AccessCtx): Promise<void> {
  const raw = rawDbOf(ctx.db);
  if (!raw || SHARES.has(ctx.db) || PRIMED.has(raw)) return;
  const kept = KEPT.get(raw);
  if (kept && kept.ss.fresh >= 0) return;
  // A write that lands while the pages are read (a consumer folding an event, on a slow disk or a busy loop) moves the counters, and what was read is then thrown away. Read again, in pages: the alternative
  // is shareOf reading every row in one stretch (about 100 ms on a Space of 38,000 records), which held the loop over its bound in the first requests after a start. Only after PRIME_TRIES does that remain.
  for (let attempt = 0; attempt < PRIME_TRIES; attempt++) {
    const st = stateOf(ctx.db);
    if (!st) return;
    const ss = loadShare(ctx, []);
    ss.byRes = new Map(); // filled with the rows below; folders and placement are read by loadShare; the my_access rows are added a page at a time below, so no step holds the loop for all of them
    for (let after = 0; ; ) {
      let page: Record<string, unknown>[];
      try {
        page = ctx.db.all(
          "SELECT rowid AS _rid, * FROM access_my_access WHERE rowid > ? ORDER BY rowid LIMIT 2000",
          after,
        ) as Record<string, unknown>[];
      } catch {
        return; // a Space from before the table: shareOf reads what there is, as it always did
      }
      for (const r of page) {
        after = Number(r["_rid"]);
        delete r["_rid"];
      }
      addAccessRows(ss, page);
      if (page.length < 2000) break;
      await loopTurn();
    }
    await loopYield();
    const now = stateOf(ctx.db);
    if (!now || now.rows !== st.rows || now.folders !== st.folders) {
      shareKept.primeMoved++;
      continue;
    }
    PRIMED.set(raw, { ss, rows: st.rows, folders: st.folders });
    return;
  }
}
/** How many times primeShare reads again when the tables moved under it. */
const PRIME_TRIES = 4;

function persistFolders(ctx: AccessCtx, ss: ShareStore): void {
  const db = ctx.db;
  db.run("DELETE FROM access_folders");
  for (const f of ss.folders.values()) {
    db.run(
      "INSERT INTO access_folders (id,resourceType,name,parentId,scope,owner,createdAt,version) VALUES (?,?,?,?,?,?,?,?)",
      f.id,
      f.type,
      f.name,
      f.parentId,
      f.scope,
      f.owner,
      f.createdAt,
      1,
    );
  }
  db.run("DELETE FROM access_placement");
  db.run("DELETE FROM access_placement_prev");
  for (const [key, folderId] of ss.placement) {
    const cut = key.indexOf(":");
    const type = key.slice(0, cut);
    const id = key.slice(cut + 1);
    db.run(
      "INSERT INTO access_placement (id,resourceType,resourceId,folderId,version) VALUES (?,?,?,?,?)",
      `plc_${fnv(key)}${fnv(id)}`,
      type,
      id,
      folderId,
      1,
    );
    db.run(
      "INSERT INTO access_placement_prev (resourceType,resourceId,prevParent) VALUES (?,?,?)",
      type,
      id,
      ss.prev.get(key) ?? null,
    );
  }
}

const accessId = (person: string, type: string, id: string): string =>
  `acc_${fnv(person)}${fnv(`${type}:${id}`)}${fnv(`${id}:${person}`)}`;

// ---- levels: who may do what to a resource ---------------------------------------------------------------------------

const rank = (type: string, l: Level): number => ladderFor(type as ResourceType).indexOf(l);
export function atLeast(type: string, have: Level | null, need: Level): boolean {
  return have !== null && levelIncludes(type as ResourceType, have, need);
}
function higher(type: string, a: Level | null, b: Level): Level {
  return a === null || rank(type, b) > rank(type, a) ? b : a;
}
function lower(type: string, a: Level | null, b: Level | null): Level | null {
  if (a === null || b === null) return null;
  return rank(type, a) <= rank(type, b) ? a : b;
}

/** Grants that reach this subject on the resource: its own, its ancestors' and the whole type's. Same tests as the kernel's `collect`. */
function matched(snap: AccessSnapshot, store: AccessStore, s: Info, res: ResourceRec, now: number): GRec[] {
  const out: GRec[] = [];
  const chain = snap.chain(res.id);
  if (!chain) return out;
  const row = store.resourceRow(res.id);
  const lists: (readonly GRec[] | undefined)[] = chain.map((c) => snap.grantsOn(c.id));
  lists.push(snap.typeWide(res.type));
  for (const l of lists) {
    if (!l) continue;
    for (const g of l) {
      if (!s.keys.has(g.key) || g.exp <= now || now < g.nb || now > g.na) continue;
      if (g.filter !== null && (!row || !evalExpr(g.filter, row, res.ownerId, s.p.id))) continue;
      out.push(g);
    }
  }
  return out;
}

function levelOfInfo(snap: AccessSnapshot, store: AccessStore, s: Info, res: ResourceRec, now: number): Level | null {
  // a narrowing keeps this principal out of the thing, whatever a grant above says (kernel narrowedOutSubject)
  if (snap.hasNarrowers() && snap.narrowedOutSubject(res.id, s.p)) return null;
  if (res.ownerId === s.p.id) return "manage";
  let best: Level | null = null;
  for (const g of matched(snap, store, s, res, now)) best = higher(res.type, best, g.row.level);
  return best;
}

/** The effective level one principal holds on a resource, or null when authorize would deny a view. Agents and services are capped like authorize caps them. */
export function levelFor(
  store: AccessStore,
  principal: string,
  res: ResourceRec,
  now: number,
  actingFor?: string,
  snap: AccessSnapshot = store.snapshot(),
  asksToShare = false,
): Level | null {
  const row = store.resourceRow(res.id);
  const d = authorize(snap, {
    principal,
    ...(actingFor && actingFor !== principal ? { actingFor } : {}),
    action: { perm: null, level: "view" },
    resource: { type: res.type, id: res.id },
    ...(row ? { row } : {}),
    now,
    ...(asksToShare ? { asksToShare } : {}),
  });
  if (d.effect !== "allow") return null;
  const me = snap.info(principal);
  if (!me) return null;
  const subjects: Info[] = [me];
  const add = (id: string | null | undefined): void => {
    const i = id ? snap.info(id) : null;
    if (i && !subjects.includes(i)) subjects.push(i);
  };
  if (me.p.kind === "svc") add(me.p.owner);
  if (actingFor && actingFor !== principal) add(actingFor);
  let level: Level | null = levelOfInfo(snap, store, me, res, now);
  for (const s of subjects.slice(1)) level = lower(res.type, level, levelOfInfo(snap, store, s, res, now));
  return level;
}

/** The id of the person the caller acts for. The host's ctx carries it as a string (reading `.id` of that was undefined, so an agent acting for a person was judged as an agent with no one behind it). */
export function actingId(ctx: { actingFor?: Ref | string | undefined }): string | undefined {
  const a = ctx.actingFor;
  return typeof a === "string" ? a : a?.id;
}

function callerLevel(ctx: ShareCtx, store: AccessStore, res: ResourceRec): Level | null {
  return levelFor(store, ctx.principal.id, res, ctx.now(), actingId(ctx), undefined, ctx.asksToShare);
}

/**
 * A thing cut off from the Space (only people added, only me) that the caller holds nothing on reads as one that does not exist: the same answer resourceOf gives a made-up id, so neither a
 * refusal nor a quiet "nothing to do" tells an outsider a hidden agent, folder or record is there (review of fbfb021cd). Run before any early answer.
 */
function hideFrom(ctx: ShareCtx, store: AccessStore, res: ResourceRec): void {
  if ((res.row?.["audience"] === "added" || res.row?.["audience"] === "me") && callerLevel(ctx, store, res) === null)
    raise(ctx.trace.traceId, "validation.not_found", "no such resource");
}

function must(ctx: ShareCtx, store: AccessStore, res: ResourceRec, need: Level, what: string): Level {
  hideFrom(ctx, store, res);
  const have = callerLevel(ctx, store, res);
  if (!atLeast(res.type, have, need)) raise(ctx.trace.traceId, "permission.no_grant", `${what} needs ${need} on this`);
  return have!;
}

function resourceOf(ctx: AccessCtx, store: AccessStore, ref: ResourceRef): ResourceRec {
  const res = store.resources.get(ref.id);
  if (!res || res.type !== ref.type) raise(ctx.trace.traceId, "validation.not_found", "no such resource");
  return res;
}

function folderOf(
  ctx: AccessCtx,
  ss: ShareStore,
  store: AccessStore,
  id: string,
): { rec: FolderRec; res: ResourceRec } {
  const rec = ss.folders.get(id);
  const res = store.resources.get(id);
  if (!rec || !res) raise(ctx.trace.traceId, "validation.not_found", "no such folder");
  return { rec, res };
}

/**
 * Does this principal's clearance reach what the resource is labelled? The label half of authorize's rule 3 on its own, read from the same snapshot (the effective label: the resource's own and every
 * folder above it, against the clearance of the principal's roles). A thing labelled above a principal's clearance is refused to them whatever it is granted (authorize answers above_clearance), so a
 * caller asks this before it stores or shares a key for an agent. An unknown or suspended principal clears nothing.
 * The input is called `target`, not `resource`, so the gateway does not run its own access check on it first: that check answers "restricted beyond what you can open", which would tell a person
 * the folder is there and how it is labelled. This handler gives the one answer for "cannot see it" and "does not exist".
 * WHO MAY ASK: the server, a call another capability made (the Vault request handler), or a person who may put something into the resource (Edit on it). Anyone else, including a person who cannot see the resource at all, gets the answer a made-up id gets
 * (not found), so the call tells nobody that a hidden folder exists or how it is labelled.
 */
export async function clears(ctx: AccessCtx, input: { principal: Ref; target: ResourceRef }) {
  const store = storeOf(ctx);
  const res = resourceOf(ctx, store, input.target);
  // the server, or a call another capability made (vault.requests.fulfil deciding where a key may land: it is the server asking, not the caller browsing folders), answers for any target
  if (!isSystemCall(ctx as ShareCtx & { depth?: number; forwarded?: boolean })) {
    const sc = ctx as ShareCtx;
    // no hideFrom needed: a caller with no level on a hidden target has no Edit either, and gets the same not found
    const person = ctx.principal.kind === "person" || actingId(sc) !== undefined;
    if (!person || !atLeast(res.type, callerLevel(sc, store, res), "edit"))
      raise(ctx.trace.traceId, "validation.not_found", "no such resource");
  }
  const snap = store.snapshot();
  const who = snap.info(input.principal.id);
  return { clears: !!who && who.p.status === "active" && snap.effectiveLabel(res.id) <= who.clearance };
}

// ---- my_access ---------------------------------------------------------------------------------------------------------

const live = (g: GRec, now: number): boolean => g.exp > now && now >= g.nb && now <= g.na;

/** Candidate grants for classifying a row: the person's own matched grants, or for an owner every grant that gives someone else access. */
function classify(
  ss: ShareStore,
  snap: AccessSnapshot,
  store: AccessStore,
  s: Info,
  res: ResourceRec,
  now: number,
): Via {
  const owner = res.ownerId === s.p.id;
  const found = new Set<Via>();
  const consider = (g: GRec): void => {
    const where = g.row.resource_id;
    const onSelf = where === null || where === res.id;
    if (g.key === `group:${EVERYONE}` || (!onSelf && where !== null && ss.folders.get(where)?.scope === "space"))
      found.add("space");
    else if (!onSelf) found.add("folder");
    else found.add("grant");
  };
  if (owner) {
    const chain = snap.chain(res.id) ?? [];
    for (const c of chain) {
      for (const g of snap.grantsOn(c.id) ?? []) {
        if (g.key === `actor:${s.p.id}` || !live(g, now)) continue;
        consider(g);
      }
    }
    if (found.has("space")) return "space";
    if (found.has("folder")) return "folder";
    if (found.has("grant")) return "grant";
    return "owner";
  }
  for (const g of matched(snap, store, s, res, now)) consider(g);
  if (found.has("grant")) return "grant";
  if (found.has("folder")) return "folder";
  if (found.has("space")) return "space";
  return "grant";
}

function rowFor(
  ss: ShareStore,
  store: AccessStore,
  snap: AccessSnapshot,
  person: string,
  res: ResourceRec,
  now: number,
): AccessRow | null {
  const row = store.resourceRow(res.id);
  const d = authorize(snap, {
    principal: person,
    action: { perm: null, level: "view" },
    resource: { type: res.type, id: res.id },
    ...(row ? { row } : {}),
    now,
  });
  if (d.effect !== "allow") return null;
  const s = snap.info(person);
  if (!s) return null;
  const level = levelOfInfo(snap, store, s, res, now);
  if (level === null) return null;
  return { person, type: res.type, id: res.id, level, via: classify(ss, snap, store, s, res, now) };
}

function rowsByResource(ss: ShareStore): Map<string, Set<string>> {
  if (!ss.byRes) {
    ss.byRes = new Map();
    for (const [key, row] of ss.access) {
      const keys = ss.byRes.get(row.id) ?? new Set<string>();
      keys.add(key);
      ss.byRes.set(row.id, keys);
    }
  }
  return ss.byRes;
}
function setRow(ss: ShareStore, key: string, row: AccessRow): void {
  const old = ss.access.get(key);
  ss.access.set(key, row);
  if (!ss.byRes) return;
  if (old && old.id !== row.id) ss.byRes.get(old.id)?.delete(key);
  const keys = ss.byRes.get(row.id) ?? new Set<string>();
  keys.add(key);
  ss.byRes.set(row.id, keys);
}
function dropRow(ss: ShareStore, key: string): void {
  const old = ss.access.get(key);
  ss.access.delete(key);
  if (old) ss.byRes?.get(old.id)?.delete(key);
}

const KIDS = new WeakMap<object, { version: number; size: number; kids: Map<string, string[]> }>();
/** The children of each resource, kept for as long as the resources map stands (a sealed map says when it changed). */
function kidsOf(resources: Map<string, ResourceRec>): Map<string, string[]> {
  const version = (resources as { version?: number }).version;
  const had = version === undefined ? undefined : KIDS.get(resources);
  if (had && had.version === version && had.size === resources.size) return had.kids;
  const kids = new Map<string, string[]>();
  for (const r of resources.values()) {
    if (r.parentId === null) continue;
    const l = kids.get(r.parentId) ?? [];
    l.push(r.id);
    kids.set(r.parentId, l);
  }
  if (version !== undefined) KIDS.set(resources, { version, size: resources.size, kids });
  return kids;
}

function descendants(store: AccessStore, roots: readonly string[]): Set<string> {
  const kids = kidsOf(store.resources);
  const out = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const k of kids.get(id) ?? []) queue.push(k);
  }
  return out;
}

/** The rows my_access holds for these people over the resources in `scope` (every resource when null), worked out from the store and the share state, writing nothing. */
function computeRows(
  ss: ShareStore,
  store: AccessStore,
  snap: AccessSnapshot,
  people: readonly string[],
  scope: Set<string> | null,
  now: number,
): Map<string, AccessRow> {
  const next = new Map<string, AccessRow>();
  for (const res of store.resources.values()) {
    if (scope && !scope.has(res.id)) continue;
    for (const person of people) {
      const row = rowFor(ss, store, snap, person, res, now);
      if (row) next.set(ak(person, row.type, row.id), row);
    }
  }
  return next;
}

/** The snapshot rows are worked out against: without the role grants the host's decisions add to a kept snapshot (what a reader did before this call must not change them). */
function snapshotForRows(store: AccessStore): AccessSnapshot {
  const snap = store.snapshot();
  return hasRoleGrants(snap) ? store.buildSnapshot() : snap;
}
const activePeople = (store: AccessStore): string[] =>
  [...store.principals.values()].filter((p) => p.kind === "person" && p.status === "active").map((p) => p.id);
/** The people whose rows are worked out: those named (when any are), and active. A person named who is gone or suspended is worked out as nobody, so the rows they had are dropped. */
const peopleToWork = (store: AccessStore, who: readonly string[] | null): string[] =>
  who
    ? who.filter((id) => store.principals.get(id)?.kind === "person" && store.principals.get(id)?.status === "active")
    : activePeople(store);

/** Put `next` (the rows worked out for `scope`) into the cache in memory, and say which rows to delete from and write to the table. Writes nothing to the table. */
function applyRows(
  ctx: AccessCtx,
  store: AccessStore,
  ss: ShareStore,
  roots: readonly string[] | "all",
  scope: Set<string> | null,
  next: Map<string, AccessRow>,
  now: number,
  who: ReadonlySet<string> | null = null,
): { gone: AccessRow[]; touched: AccessRow[] } {
  const steps = applyRowsSteps(ctx, store, ss, roots, scope, next, now, who);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** `applyRows` with a turn of the loop every 20,000 rows (the first build of a view of 38,000 resources and several people went through every cached row in one stretch: 70 ms). */
async function applyRowsSliced(
  ctx: AccessCtx,
  store: AccessStore,
  ss: ShareStore,
  roots: readonly string[] | "all",
  scope: Set<string> | null,
  next: Map<string, AccessRow>,
  now: number,
  who: ReadonlySet<string> | null,
  turn: () => Promise<void>,
): Promise<{ gone: AccessRow[]; touched: AccessRow[] }> {
  const steps = applyRowsSteps(ctx, store, ss, roots, scope, next, now, who);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    await turn();
  }
}

function* applyRowsSteps(
  ctx: AccessCtx,
  store: AccessStore,
  ss: ShareStore,
  roots: readonly string[] | "all",
  scope: Set<string> | null,
  next: Map<string, AccessRow>,
  now: number,
  who: ReadonlySet<string> | null,
): Generator<void, { gone: AccessRow[]; touched: AccessRow[] }, void> {
  const same = (a: AccessRow, b: AccessRow): boolean => a.level === b.level && a.via === b.via;
  const gone: AccessRow[] = [];
  const dropIfGone = (key: string): void => {
    const old = ss.access.get(key);
    if (who && old && !who.has(old.person)) return; // somebody this rebuild was not asked about
    if (old && !next.get(key)) {
      dropRow(ss, key);
      gone.push(old);
    }
  };
  if (scope === null || (roots !== "all" && roots.some((id) => !store.resources.has(id)))) {
    // everything, or a thing that is no longer there is among the roots: every cached row is looked at
    // the live map is walked (a row dropped while walking it is safe), not a copy of it; a turn of the loop every 20,000 rows
    let seen = 0;
    for (const [key, old] of ss.access) {
      const inScope = scope === null || scope.has(old.id) || !store.resources.has(old.id);
      if (inScope) dropIfGone(key);
      if (++seen % 20_000 === 0) yield;
    }
  } else {
    // the rows of what is in scope, and those of a resource that is no longer there (a lookup per resource, not per row)
    const index = rowsByResource(ss);
    const ids = new Set(scope);
    for (const id of index.keys()) if (!store.resources.has(id)) ids.add(id);
    for (const id of ids) for (const key of [...(index.get(id) ?? [])]) dropIfGone(key);
  }
  const touched: AccessRow[] = [];
  let put = 0;
  for (const [key, row] of next) {
    if (++put % 20_000 === 0) yield;
    const old = ss.access.get(key);
    if (old && same(old, row)) continue;
    if (old) gone.push(old);
    setRow(ss, key, row);
    touched.push(row);
  }
  ss.fresh = store.epoch;
  let until = Infinity;
  for (const g of store.grants.values()) {
    for (const t of [g.conditions.expiresAt, g.conditions.window?.from, g.conditions.window?.to])
      if (t !== undefined && t > now && t < until) until = t;
  }
  ss.until = until;
  return { gone, touched };
}

const deleteRow = (ctx: AccessCtx, g: AccessRow): void =>
  void ctx.db.run("DELETE FROM access_my_access WHERE id = ?", accessId(g.person, g.type, g.id));
const insertRow = (ctx: AccessCtx, r: AccessRow): void =>
  void ctx.db.run(
    "INSERT OR REPLACE INTO access_my_access (id,person,resourceType,resourceId,level,via,version,updated_at) VALUES (?,?,?,?,?,?,?,?)",
    accessId(r.person, r.type, r.id),
    r.person,
    r.type,
    r.id,
    r.level,
    r.via,
    1,
    ctx.now(),
  );
/** The cache could not be written: it is not trusted and the kept copy goes. */
function writeFailed(ctx: AccessCtx, ss: ShareStore, e: unknown): never {
  ss.fresh = -1;
  const raw = rawDbOf(ctx.db);
  if (raw) KEPT.delete(raw);
  throw e;
}

/** Bring my_access up to date. `roots` limits the work to those resources and what sits under them, and is honoured only when the cache was fresh before the change. */
function rebuild(
  ctx: AccessCtx,
  store: AccessStore,
  ss: ShareStore,
  roots: readonly string[] | "all",
  who: readonly string[] | null = null,
): void {
  const snap = snapshotForRows(store);
  const now = ctx.now();
  const scope = roots === "all" ? null : descendants(store, roots);
  const next = computeRows(ss, store, snap, peopleToWork(store, who), scope, now);
  const { gone, touched } = applyRows(ctx, store, ss, roots, scope, next, now, who ? new Set(who) : null);
  try {
    // the rows of one rebuild are one transaction: each statement was a commit of its own, and a change to a hundred files (an export of a connector) paid for a few hundred commits, each dearer on a bigger database
    const write = (): void => {
      for (const g of gone) deleteRow(ctx, g);
      for (const r of touched) insertRow(ctx, r);
    };
    if (ctx.db.batch) ctx.db.batch(write);
    else write();
  } catch (e) {
    writeFailed(ctx, ss, e);
  }
}

// ---- the first build of a big view, in slices ----
//
// A reader that finds the cache stale for the whole Space (the first list after a start, or after a sync that moved the view on) worked every row out and wrote every row in one go: a Space of 50,000 records held
// the server for a second (24 Nov 2026, found timing a 50,000-row export). `settleView` does the same work in slices with a turn for other requests between. Nobody sees a half-built view: the rows are worked out
// into a map of their own, the cache the caller holds is private to the call until `publish`, and a reader that finds a build under way waits for it and then takes what it kept. A table written in slices is only ever
// read back as the base of a diff (the cache loaded from it is never trusted as current), so a build that stops half way costs the next reader a longer diff and nothing else.

/** Views smaller than this (resources times people) are built in one go: slicing them costs more than it saves. */
const SLICE_FROM = 2000;
/** For the tests only: the size from which a view is built in slices, so a test can exercise slicing on a few hundred records. Never set by the product. */
export const sliceTuning = { from: SLICE_FROM };
/** Rows written to the table per transaction when a view is written in slices. */
const WRITE_SLICE = 1500;
const BUILDING = new WeakMap<object, Promise<void>>();
/** For the tests only: run once, between two slices of a build (a test that changes who may see what while the rows are being worked out). Never set by the product. */
export const sliceHook: { run: ((store: AccessStore) => Promise<void>) | null } = { run: null };

async function computeRowsAsync(
  ss: ShareStore,
  store: AccessStore,
  snap: AccessSnapshot,
  people: readonly string[],
  scope: Set<string> | null,
  now: number,
  turn: () => Promise<void>,
  overtaken: () => boolean,
): Promise<Map<string, AccessRow> | null> {
  const next = new Map<string, AccessRow>();
  for (const res of store.resources.values()) {
    if (scope && !scope.has(res.id)) continue;
    for (const person of people) {
      const row = rowFor(ss, store, snap, person, res, now);
      if (row) next.set(ak(person, row.type, row.id), row);
    }
    await turn();
    // the access state moved on while the rows were being worked out (a writer committed): what is worked out is old, so stop now and not after the rest of it
    if (overtaken()) return null;
    const hook = sliceHook.run;
    if (hook) {
      sliceHook.run = null;
      await hook(store);
    }
  }
  return next;
}

async function buildSliced(
  ctx: AccessCtx,
  store: AccessStore,
  ss: ShareStore,
  roots: readonly string[] | "all",
  scope: Set<string> | null,
  who: readonly string[] | null = null,
): Promise<boolean> {
  shareKept.sliced++;
  const turn = turns();
  // the rows are worked out against the world as it stands now; if the store moves on while the slices run (access.sync folds a revoke, a role change, a label), what was worked out is old, and is not applied
  const epoch0 = store.epoch;
  // the view access.sync keeps is folded in place (the epoch moves) or replaced by a new one (this store is no longer the view): either way the world is not the one the rows were worked out against
  const moved = (): boolean => store.epoch !== epoch0 || storeOf(ctx) !== store;
  const snap = snapshotForRows(store);
  const now = ctx.now();
  const folders0 = stateOf(ctx.db)?.folders;
  const next = await computeRowsAsync(
    ss,
    store,
    snap,
    peopleToWork(store, who),
    scope,
    now,
    turn,
    () => store.epoch !== epoch0,
  );
  if (!next || moved()) {
    shareKept.discarded++;
    return false;
  }
  const { gone, touched } = await applyRowsSliced(
    ctx,
    store,
    ss,
    roots,
    scope,
    next,
    now,
    who ? new Set(who) : null,
    turn,
  );
  if (who) ss.pendingWho = [];
  else ss.pending = [];
  // the table is written a slice at a time; any write to it that is not ours between two slices (another call, a peer) means the copy is not kept for the next call
  let clean = true;
  let seen = stateOf(ctx.db)?.rows;
  const slice = (f: () => void): void => {
    if (stateOf(ctx.db)?.rows !== seen) clean = false;
    if (ctx.db.batch) ctx.db.batch(f);
    else f();
    seen = stateOf(ctx.db)?.rows;
  };
  try {
    for (let i = 0; i < gone.length; i += WRITE_SLICE) {
      slice(() => {
        for (const g of gone.slice(i, i + WRITE_SLICE)) deleteRow(ctx, g);
      });
      await turn();
    }
    for (let i = 0; i < touched.length; i += WRITE_SLICE) {
      slice(() => {
        for (const r of touched.slice(i, i + WRITE_SLICE)) insertRow(ctx, r);
      });
      await turn();
    }
  } catch (e) {
    writeFailed(ctx, ss, e);
  }
  // (a write to the table that is not ours inside one slice cannot happen: a slice is one synchronous transaction)
  if (clean && stateOf(ctx.db)?.folders === folders0 && ss.fresh === store.epoch && !moved()) publish(ctx, store, ss);
  return true;
}

/**
 * Called first by a writer of shares and folders. A writer that finds the view stale for a big Space would work every row out in the same step as its change (the first share after a sync held the server for a
 * second); here the view is built first, in slices, as a reader would build it (or the build under way is waited for), and the writer then finds a kept copy to scope its own change on: its change is made after
 * the view is published, on a whole base, and nothing it writes is lost to a build that was half way.
 */
export async function settleForWriter(ctx: AccessCtx): Promise<void> {
  if (isReader(ctx)) return settleView(ctx);
  if (SHARES.has(ctx.db)) return;
  // the store this call will work on is the one the last call kept warm, and the share state kept with it was built for that very store at its epoch, from the tables as they stand: nothing to settle
  // (settling reads the kept view of the sync, a different store, and works out what changed between the two over every resource)
  const warm = peekWarm(ctx);
  const raw = rawDbOf(ctx.db);
  const kept = raw ? KEPT.get(raw) : undefined;
  if (
    warm &&
    kept &&
    kept.store === warm &&
    kept.epoch === warm.epoch &&
    kept.ss.fresh >= 0 &&
    ctx.now() < kept.ss.until
  ) {
    const st = stateOf(ctx.db);
    if (st && st.rows === kept.rows && st.folders === kept.folders) {
      shareKept.settleSkips++;
      return;
    }
  }
  await primeShare(ctx);
  try {
    await settleView(asReader(ctx));
  } finally {
    dropShare(ctx.db);
  }
}

/**
 * Called first by a reader that is about to ask for the whole view (access.lists, folders.list). When the cache is stale for the whole Space and the Space is big, build it here in slices (or wait for the build
 * that is under way) so the sync path that follows finds it fresh. Anything else (a small Space, a cache that only needs a few resources worked out again, a writer) is left to that sync path as before.
 */
export async function settleView(ctx: AccessCtx): Promise<void> {
  if (!isReader(ctx)) return;
  const raw = rawDbOf(ctx.db);
  if (!raw) return;
  await primeShare(ctx);
  for (let tries = 0; tries < 3; tries++) {
    const store = storeOf(ctx);
    const ss = shareOf(ctx);
    // stale for the whole Space (the first read after a start, or the world moved too far), or fresh but with many resources to work out again (a sync that added thousands of records): either way the same work, in slices
    const fresh = isFresh(ctx, store, ss);
    if (fresh && !ss.pending.length && !ss.pendingWho.length) return;
    // fresh: the resources to work out again (for everyone) first, then the people (over every resource); stale: everything
    const roots: readonly string[] | "all" = fresh && ss.pending.length ? [...ss.pending] : "all";
    const who: readonly string[] | null = fresh && !ss.pending.length ? [...ss.pendingWho] : null;
    const scope = roots === "all" ? null : descendants(store, roots);
    if (
      (scope ? scope.size : store.resources.size) *
        Math.max(1, who ? peopleToWork(store, who).length : activePeople(store).length) <
      sliceTuning.from
    )
      return;
    const under = BUILDING.get(raw);
    if (under) {
      await under.catch(() => undefined);
      dropShare(ctx.db);
      continue;
    }
    const build = buildSliced(ctx, store, ss, roots, scope, who);
    BUILDING.set(
      raw,
      build.then(
        () => undefined,
        () => undefined,
      ),
    );
    let applied = false;
    try {
      applied = await build;
    } finally {
      BUILDING.delete(raw);
      // the call asks for its share state again: the kept copy this build made, brought up to date by what changed meanwhile, and not the one it started with. Where the build did one part of the work (the resources
      // changed, the people changed are still to do) this call's own state is kept: it is what the next part is worked out on, and nothing is published until both are done
      if (!applied || !(ss.pending.length || ss.pendingWho.length)) dropShare(ctx.db);
    }
    // the store moved on while it was worked out: nothing was applied, and the view is looked at again as it is now
    if (applied && !(ss.pending.length || ss.pendingWho.length)) return;
  }
}

/** Is the cache built for this store's epoch and not expired? Work still pending (see `pending`) does not count against it: a writer scopes its own change on top of it, a reader works it off in `ensureFresh`. */
function isFresh(ctx: AccessCtx, store: AccessStore, ss: ShareStore): boolean {
  return ss.fresh === store.epoch && ctx.now() < ss.until;
}

/** Keep what this call built for the next call (a reader after its read, a writer once its change is committed), with the counters it was built against. */
function publish(ctx: AccessCtx, store: AccessStore, ss: ShareStore, resources?: readonly string[]): void {
  const raw = rawDbOf(ctx.db);
  const st = raw ? stateOf(ctx.db) : null;
  if (!raw || !st || ss.fresh !== store.epoch || ss.pending.length || ss.pendingWho.length) return;
  // a change to these resources only, on the store the kept copy was built for, one epoch on: the base of that copy is brought up to date for them (a copy of 38,000 resources took 10 ms to 20 ms per call)
  const from = ss.from;
  ss.from = null;
  let base: Base;
  if (resources && from && from.store === store && from.epoch + 1 === store.epoch) {
    for (const id of resources) {
      const r = store.resources.get(id);
      if (r) from.base.resources.set(id, r);
      else from.base.resources.delete(id);
    }
    // no map and version here: this base holds the writer's own rows, which the sealed map's log knows nothing of
    base = {
      resources: from.base.resources,
      grants: new Map(store.grants),
      rest: restOf(store),
      people: peopleOf(store),
    };
  } else {
    if (!from) shareKept.copyNoFrom++;
    else if (from.base.resMap !== store.resources || from.base.resVersion === undefined) shareKept.copyOtherMap++;
    const up = from ? bringUp(from.base, store) : null;
    if (from && !up && from.base.resMap === store.resources && from.base.resVersion !== undefined)
      shareKept.copyNoLog++;
    if (up) {
      base = up;
      shareKept.baseReused++;
    } else {
      base = baseOf(store);
      shareKept.baseCopied++;
    }
  }
  KEPT.set(raw, { store, epoch: store.epoch, ss, base, rows: st.rows, folders: st.folders, stamp: stampNow(ctx.db) });
}

function ensureFresh(ctx: AccessCtx, store: AccessStore, ss: ShareStore): void {
  const reader = isReader(ctx);
  if (isFresh(ctx, store, ss)) {
    if (!ss.pending.length && !ss.pendingWho.length) return;
    const roots = ss.pending;
    const who = ss.pendingWho;
    ss.pending = [];
    ss.pendingWho = [];
    if (roots.length) rebuild(ctx, store, ss, roots);
    if (who.length) rebuild(ctx, store, ss, "all", who);
    shareKept.incremental++;
  } else {
    ss.pending = [];
    ss.pendingWho = [];
    rebuild(ctx, store, ss, "all");
    shareKept.built++;
  }
  if (reader) publish(ctx, store, ss);
}

/** After a change: persist, then refresh my_access for the affected subtree (or everything when the cache was already stale), and keep the result for the next call. */
function commit(
  ctx: AccessCtx,
  store: AccessStore,
  ss: ShareStore,
  wasFresh: boolean,
  roots: readonly string[],
  persistFolderTables: boolean,
  resourcesOnly = false,
): void {
  if (persistFolderTables) persistFolders(ctx, ss);
  const pending = ss.pending;
  const who = ss.pendingWho;
  ss.pending = [];
  ss.pendingWho = [];
  rebuild(ctx, store, ss, wasFresh ? [...new Set([...roots, ...pending])] : "all");
  if (wasFresh && who.length) rebuild(ctx, store, ss, "all", who);
  if (!isReader(ctx)) publish(ctx, store, ss, resourcesOnly ? [...new Set([...roots, ...pending])] : undefined);
}

// ---- the folder owner's own grant ---
// Whoever owns a folder keeps, on a row of their own, the most that anybody it was shared with holds there, so what a colleague adds opens for its owner too. Nobody sees or removes the row: the owner is listed once, as the owner.
const OWNER_SOURCE = "folder-owner:";
export const isOwnersOwn = (store: AccessStore, g: GrantRec): boolean =>
  g.source?.startsWith(OWNER_SOURCE) === true && store.resources.get(g.resource.id)?.ownerId === g.subject.id;

function keepOwnerRow(ctx: ShareCtx, store: AccessStore, res: ResourceRec, level: Level): void {
  const owner = res.ownerId;
  if (res.type !== "folder" || !owner || res.row?.["spaceOwned"] === true || store.principals.get(owner)?.kind !== "person") return;
  const have = [...store.grants.values()].find((g) => g.resource.id === res.id && g.source === OWNER_SOURCE + res.id && g.subject.id === owner);
  if (have) {
    if (rank(res.type, level) > rank(res.type, have.level)) have.level = level;
    return;
  }
  const source = OWNER_SOURCE + res.id;
  const grant: GrantRec = { id: nid("gnt"), subject: { kind: "person", id: owner }, resource: { type: res.type, id: res.id }, level, conditions: {}, by: ctx.principal.id, createdAt: ctx.now(), source };
  store.grants.set(grant.id, grant);
  ctx.emit("grant.created", grant.id, { grantId: grant.id, subject: grant.subject, resource: grant.resource, level, source });
}

/** A folder handed over (access.transfer_ownership) may hold things that are not the new owner's: the new owner gets their own row, at the most anybody else holds there. */
export function ownerRowAfterHandover(ctx: AccessCtx, store: AccessStore, res: ResourceRec): void {
  let level: Level | undefined;
  for (const g of store.grants.values())
    if (g.resource.id === res.id && g.subject.kind !== "link" && g.subject.id !== res.ownerId && (!level || rank(res.type, g.level) > rank(res.type, level)))
      level = g.level;
  if (level) keepOwnerRow(ctx as ShareCtx, store, res, level);
}

// ---- access.share, access.unshare, access.shares_of -------------------------------------------------------------------

function checkSubject(ctx: AccessCtx, store: AccessStore, subject: SubjectRef): void {
  const trace = ctx.trace.traceId;
  if (subject.kind === "link") return;
  if (subject.kind === "group") {
    if (!store.groups.has(subject.id)) raise(trace, "validation.not_found", "no such group");
    return;
  }
  if (subject.kind === "role") {
    if (!store.roles.has(subject.id)) raise(trace, "validation.not_found", "no such role");
    return;
  }
  if (!PERSON_KINDS.has(subject.kind)) raise(trace, "validation.bad_input", "unknown subject kind");
  const p = store.principals.get(subject.id);
  if (!p) raise(trace, "validation.not_found", "no such person, agent or actor");
  if (p.kind !== subject.kind)
    raise(trace, "validation.bad_input", `${subject.id} is a ${p.kind}, not a ${subject.kind}`);
  if (p.status === "removed") raise(trace, "validation.precondition_failed", p.kind === "person" ? "This person is no longer in the company." : "That one was removed.");
}

function checkConditions(ctx: AccessCtx, c: Cond | undefined): Cond {
  const out: Cond = {};
  if (!c) return out;
  if (c.rowFilter !== undefined && c.rowFilter !== null) {
    if (!isExpr(c.rowFilter))
      raise(ctx.trace.traceId, "validation.bad_input", "row filter is outside the expression subset");
    out.rowFilter = c.rowFilter;
  }
  if (c.hiddenFields) out.hiddenFields = [...c.hiddenFields];
  if (c.labelCeiling) out.labelCeiling = c.labelCeiling;
  if (c.window) {
    if (c.window.from >= c.window.to || c.window.to <= ctx.now())
      raise(
        ctx.trace.traceId,
        "validation.precondition_failed",
        "the access window must end after its start and after now",
      );
    out.window = { from: c.window.from, to: c.window.to };
  }
  if (c.expiresAt !== undefined) {
    if (c.expiresAt <= ctx.now())
      raise(ctx.trace.traceId, "validation.precondition_failed", "the expiry is already past");
    out.expiresAt = c.expiresAt;
  }
  if (c.export === true) out.export = true;
  if (c.reshare === true) out.reshare = true;
  if (c.narrower) {
    const only = [...new Set(c.narrower.only)];
    if (only.some((id) => !/^usr_[a-z0-9_]+$/.test(id)))
      raise(ctx.trace.traceId, "validation.bad_input", "a narrowing names people");
    out.narrower = { only };
  }
  return out;
}

const RECORDS = new Set(["record_type", "record"]);

/** May this caller (and the person they act for) export what this resource holds: the role permission, or a grant that carries it. */
export function mayExport(ctx: AccessCtx, store: AccessStore, res: ResourceRec): boolean {
  const d = authorize(decisionSnapshot(store), {
    principal: ctx.principal.id,
    ...(actingId(ctx) && actingId(ctx) !== ctx.principal.id ? { actingFor: actingId(ctx)! } : {}),
    action: { perm: "records.export", level: "view" },
    resource: { type: res.type, id: res.id },
    now: ctx.now(),
  });
  return d.effect === "allow";
}

/** The flags a grant may carry: only on records, and the export right only from someone who holds it. A flag the grant already had is not the giver's to judge. */
function assertFlags(ctx: ShareCtx, store: AccessStore, res: ResourceRec, next: Cond, before: Cond | undefined): void {
  const trace = ctx.trace.traceId;
  if (!next.export && !next.reshare) return;
  if (!RECORDS.has(res.type)) raise(trace, "validation.bad_input", "export and share are rights on records");
  if (next.export && !before?.export && !mayExport(ctx, store, res))
    raise(trace, "permission.not_contained", "you cannot export this, so you cannot give the right to");
}

/** Setting a narrowing (DESIGN-threads-data H1) needs Manage on the thing, and a thing with something above it (there is nothing to narrow on a root); it is part of the `access` scope. */
function assertNarrower(ctx: ShareCtx, store: AccessStore, res: ResourceRec, next: Cond): void {
  if (!next.narrower) return;
  const trace = ctx.trace.traceId;
  const row = store.snapshot().resource(res.id);
  if (!row || row.parent_id === null) raise(trace, "validation.bad_input", "a narrowing needs something above it to narrow");
  if (!atLeast(res.type, callerLevel(ctx, store, res), "manage"))
    raise(trace, "permission.not_contained", "only someone who manages this can narrow who reaches it");
}

/** The agent folder this thing is, or is in, when that folder is closed. For an agent: its own folder. */
function privateHome(store: AccessStore, res: ResourceRec): { ownerId: string | null; agentId?: string | undefined } | undefined {
  if (res.type === "agent") return [...store.resources.values()].find((r) => r.row?.["agentHome"] === res.id);
  if (res.type !== "folder" && res.type !== "file") return undefined;
  const at = store.snapshot().chain(res.id)?.find((c) => c.agent_home !== undefined);
  return at && { ownerId: at.owner_id, agentId: at.agent_home };
}

export const PRIVATE_AGENT_FILES =
  "This is the folder of a private agent: only you can change what is in it. Others may be given View.";

/** Would this let somebody else write a private agent's instructions, settings or files? That agent may reach its person's own things, so what steers it is as closed as the agent. Returns the agent. */
export function writesPrivateHome(store: AccessStore, res: ResourceRec, subject: SubjectRef, level: Level): string | undefined {
  if (res.type === "agent" || !atLeast(res.type, level, "edit")) return undefined;
  const home = privateHome(store, res);
  if (!home?.agentId || !isPrivateAgent(store, home.agentId)) return undefined;
  const own = (subject.kind === "person" && subject.id === home.ownerId) || subject.id === home.agentId;
  return own ? undefined : home.agentId;
}

/** Does anybody but its person and itself hold Edit or more on something in this agent's folder? Asked before the agent becomes its person's Chief of Staff. */
function othersWrite(store: AccessStore, agentId: string): boolean {
  return [...store.grants.values()].some((g) => {
    const res = g.resource.id === "*" ? undefined : store.resources.get(g.resource.id);
    if (!res || res.type === "agent" || !atLeast(res.type, g.level, "edit")) return false;
    const home = privateHome(store, res);
    if (home?.agentId !== agentId) return false;
    return !(g.subject.kind === "person" && g.subject.id === home.ownerId) && g.subject.id !== agentId;
  });
}

export const PRIVATE_AGENT_STAYS =
  "This agent is private: it is your own agent or an outside agent you connected, and it stays yours alone. Share a shared agent instead.";

/** The one person a private agent belongs to: nobody else says who may open it, approves a request for it or hands it over. It stays theirs while they are suspended and after they leave. Null when it is not private. */
export function keptByItsPerson(store: AccessStore, res: ResourceRec): string | null {
  return privateHome(store, res)?.ownerId ?? null;
}

/** A private agent, its folder and what is in it are shared by its person only: not by an owner or admin of the Space, and not by somebody who was given the agent. */
export function notTheirsToShare(ctx: ShareCtx, store: AccessStore, res: ResourceRec): boolean {
  // only the server's own services are nobody in particular here: an automation, a public form and a site are services somebody made, and are refused like anyone else
  const who = actingId(ctx) ?? (isHostOwnService(ctx.principal) ? undefined : ctx.principal.id);
  const home = who === undefined ? undefined : privateHome(store, res);
  return home !== undefined && home.ownerId !== who;
}

const ONLY_ITS_PERSON = "only the person this agent belongs to changes who it is shared with";

/** Sharing a record or a record type needs Manage, or Edit with the right to share it on. */
function mayShareOn(ctx: ShareCtx, store: AccessStore, res: ResourceRec, have: Level): boolean {
  if (notTheirsToShare(ctx, store, res)) return false;
  // an agent is shared by whoever manages it (Share's fourth level: share, rename, delete), not by an editor
  if (res.type === "agent") return atLeast(res.type, have, "manage");
  if (!RECORDS.has(res.type) || atLeast(res.type, have, "manage")) return true;
  const snap = store.snapshot();
  const acting = actingId(ctx);
  const who = [ctx.principal.id, ...(acting ? [acting] : [])];
  return who.every((id) => {
    const i = snap.info(id);
    return i !== null && matched(snap, store, i, res, ctx.now()).some((g) => g.row.conditions?.reshare === true);
  });
}

/** Lead ruling 3 Nov (l-labelinherit): no public link is made for anything Restricted, by its own label or by a folder above it. */
export const LINK_LABEL_MAX = labelRank("confidential");

function checkLink(
  ctx: ShareCtx,
  store: AccessStore,
  res: ResourceRec,
  subject: SubjectRef,
  level: Level,
  cond: Cond,
): Cond {
  const trace = ctx.trace.traceId;
  if (!TOKEN.test(subject.id)) raise(trace, "validation.bad_input", "a link grant names the token hash");
  if (level !== "view") raise(trace, "validation.precondition_failed", "a public link is view only");
  if (store.snapshot().effectiveLabel(res.id) > LINK_LABEL_MAX)
    raise(
      trace,
      "validation.precondition_failed",
      "Restricted material, or anything in a Restricted folder, never gets a public link",
    );
  const policy = store.policies.get(pkey("sharing.public_links", "space"))?.value;
  if (policy === "off") raise(trace, "validation.precondition_failed", "public links are off in this Space");
  if (policy === "admins" || policy === undefined) {
    const info = store.snapshot().info(ctx.principal.id);
    if (!info?.perms.has("access.manage"))
      raise(trace, "permission.role_lacks_permission", "only admins may make public links here");
  }
  const now = ctx.now();
  const out: Cond = { ...cond };
  if (out.expiresAt === undefined) out.expiresAt = now + LINK_DEFAULT_MS;
  if (out.expiresAt > now + LINK_MAX_MS)
    raise(trace, "validation.precondition_failed", "a public link lasts at most 90 days");
  return out;
}

/** A conservative proof: a narrower conjunction may retain the exact parent predicate. */
export function filterContained(parent: unknown, child: unknown): boolean {
  if (parent === undefined || parent === null) return true;
  if (child === undefined || child === null) return false;
  const stable = (value: unknown): string =>
    JSON.stringify(
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, item]) => [key, JSON.parse(stable(item))]),
          )
        : Array.isArray(value)
          ? value.map((item) => JSON.parse(stable(item)))
          : value,
    );
  if (stable(parent) === stable(child)) return true;
  const p = parent as { op?: string; args?: unknown[] },
    c = child as { op?: string; args?: unknown[] };
  if (p.op === "and" && p.args) return p.args.every((part) => filterContained(part, child));
  return c.op === "and" && !!c.args?.some((part) => filterContained(parent, part));
}
function hasOwnerPredicate(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const row = value as { op?: string; args?: unknown[] };
  return row.op === "owner_me" || !!row.args?.some(hasOwnerPredicate);
}
/** Every acting subject must delegate through an independent, live path. The grant being edited cannot renew itself. */
function assertDelegation(
  ctx: ShareCtx,
  store: AccessStore,
  res: ResourceRec,
  subject: SubjectRef,
  level: Level,
  conditions: Cond,
  exclude?: string,
): void {
  const have = must(ctx, store, res, "edit", "sharing");
  if (!mayShareOn(ctx, store, res, have))
    raise(ctx.trace.traceId, "permission.no_grant", "sharing this needs Manage, or the right to share it on");
  if (rank(res.type, level) > rank(res.type, have))
    raise(ctx.trace.traceId, "permission.not_contained", `you hold ${have} here and cannot give ${level}`);
  const snap = store.snapshot(),
    me = snap.info(ctx.principal.id);
  if (!me) raise(ctx.trace.traceId, "permission.no_grant");
  const subjects: Info[] = [me];
  const add = (id: string | null | undefined) => {
    const who = id ? snap.info(id) : null;
    if (who && !subjects.includes(who)) subjects.push(who);
  };
  if (me.p.kind === "svc") add(me.p.owner);
  add(actingId(ctx));
  for (const who of subjects) {
    if (res.ownerId === who.p.id) continue;
    const contained = matched(snap, store, who, res, ctx.now()).some((parent) => {
      if (
        parent.row.id === exclude ||
        rank(res.type, parent.row.level) < rank(res.type, level) ||
        !atLeast(res.type, parent.row.level, "edit")
      )
        return false;
      const original = store.grants.get(parent.row.id)?.conditions;
      if (
        Math.min(conditions.expiresAt ?? Infinity, conditions.window?.to ?? Infinity) >
          Math.min(parent.exp, parent.na) ||
        (conditions.window?.from ?? -Infinity) < parent.nb
      )
        return false;
      if (parent.hidden.some((field) => !conditions.hiddenFields?.includes(field))) return false;
      if (!filterContained(parent.filter, conditions.rowFilter)) return false;
      if (hasOwnerPredicate(parent.filter) && (subject.kind !== "person" || subject.id !== who.p.id)) return false;
      const ceiling = original?.labelCeiling;
      return !ceiling || labelRank(conditions.labelCeiling ?? "restricted") <= labelRank(ceiling);
    });
    if (!contained)
      raise(
        ctx.trace.traceId,
        "permission.not_contained",
        "The new grant must stay inside an independent current grant, including its expiry, time window, row filter, hidden fields and sensitivity ceiling.",
      );
  }
}
export async function updateGrant(ctx: ShareCtx, input: { grantId: string; level?: Level; conditions?: Cond }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx),
    grant = store.grants.get(input.grantId);
  if (!grant) raise(ctx.trace.traceId, "validation.not_found", "no such grant");
  const res = resourceOf(ctx, store, grant.resource),
    level = input.level ?? grant.level;
  let conditions = checkConditions(ctx, input.conditions ?? grant.conditions);
  checkSubject(ctx, store, grant.subject);
  if (grant.subject.kind === "link") conditions = checkLink(ctx, store, res, grant.subject, level, conditions);
  assertFlags(ctx, store, res, conditions, grant.conditions);
  assertNarrower(ctx, store, res, conditions);
  assertDelegation(ctx, store, res, grant.subject, level, conditions, grant.id);
  checkSpaceGiven(ctx as AccessCtx, store, res.type, grant.subject);
  const ss = shareOf(ctx),
    wasFresh = isFresh(ctx, store, ss);
  grant.level = level;
  grant.conditions = conditions;
  const updated: { grantId: string; level: Level; expiresAt?: number } = { grantId: grant.id, level };
  if (conditions.expiresAt !== undefined) updated.expiresAt = conditions.expiresAt;
  ctx.emit("grant.updated", grant.id, updated);
  if (grant.subject.kind !== "link" && grant.subject.id !== res.ownerId) keepOwnerRow(ctx, store, res, level);
  // a record share lowered lowers its copy on the record's folder in the same call
  const roots = [
    res.id,
    ...(grant.resource.type === "record" ? followRecordShare(ctx, store, grant.resource.id, grant.subject) : []),
  ];
  changedGrants(ctx, store);
  commit(ctx, store, ss, wasFresh, roots, false);
  return { grant: grantView(grant) };
}

/**
 * Sharing with Everyone (owner D22) is what every member gets on day one, so admins manage it: a person who may manage access (or the host's own services) gives it or raises it; anyone
 * may lower or remove it on what they manage. A restricted item never goes to everyone. Mine Vault items are refused by the Vault's own front before this.
 */
function assertEveryone(
  ctx: ShareCtx,
  store: AccessStore,
  res: ResourceRec,
  level: Level,
  grant: GrantRec | undefined,
): void {
  const trace = ctx.trace.traceId;
  if (res.label === "restricted")
    raise(
      trace,
      "validation.precondition_failed",
      "A restricted item is never shared with everyone. Share it with the people who need it.",
    );
  // the host's own service alone (#vyre for a new member, the join steps), matched exactly: no other service, and no id that merely starts with svc_
  if (isHostService(ctx.principal)) return;
  const refuse = (): never =>
    raise(
      trace,
      "permission.role_lacks_permission",
      "Only an admin shares with everyone in the Space. Ask an admin, or share it with the people who need it.",
    );
  // a guest (or an agent acting for one) never shares with Everyone, not even again at a level Everyone already holds: refused before the shortcut below
  const person = (ctx as { actingFor?: string }).actingFor ?? ctx.principal.id;
  const roles = store.rolesOf(person);
  if (roles.length > 0 && roles.every((r) => r === "rol_guest")) refuse();
  if (grant && rank(res.type, level) <= rank(res.type, grant.level)) return;
  if (!mayShareWithEveryone(store.snapshot(), ctx.principal.id)) refuse();
}

/**
 * The join step of an invite that picked an agent (members' drainJoins): the new member gets the level on it as the inviter's act, never the joiner's (who could give nothing) and never
 * the host's. It holds only while the inviter could still give it, it is tagged with the invite as its source, and a second run finds it and changes nothing. Only another capability calls it.
 */
export async function joinShare(
  ctx: ShareCtx,
  input: { resource: ResourceRef; person: string; level: Level; inviter: string; source: string },
) {
  const trace = ctx.trace.traceId;
  if (
    (((ctx as { depth?: number }).depth ?? 0) === 0 || (ctx as { forwarded?: boolean }).forwarded === true) &&
    !isHostService(ctx.principal)
  )
    raise(trace, "permission.role_lacks_permission", "This is the join step of an invite, not a direct call.");
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const res = resourceOf(ctx, store, input.resource);
  const subject: SubjectRef = { kind: "person", id: input.person };
  checkSubject(ctx, store, subject);
  input = { ...input, level: agentLevel(res.type, input.level) };
  if (!atLeast(res.type, levelFor(store, input.inviter, res, ctx.now()), input.level))
    raise(trace, "permission.not_contained", "The person who sent the invite can no longer give this.");
  const have = [...store.grants.values()].find(
    (g) =>
      g.subject.kind === "person" &&
      g.subject.id === input.person &&
      g.resource.id === res.id &&
      g.source === input.source,
  );
  if (have) return { grant: grantView(have) };
  const wasFresh = isFresh(ctx, store, ss);
  const grant: GrantRec = {
    id: nid("gnt"),
    subject,
    resource: { type: res.type, id: res.id },
    level: input.level,
    conditions: {},
    by: input.inviter,
    createdAt: ctx.now(),
    source: input.source,
  };
  store.grants.set(grant.id, grant);
  ctx.emit("grant.created", grant.id, {
    grantId: grant.id,
    subject,
    resource: grant.resource,
    level: grant.level,
    source: input.source,
  });
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [res.id], false);
  return { grant: grantView(grant) };
}

/**
 * The host writing what a chat gives its readers (modules/chat/handlers/owned.ts, run as the host for the chat calls that change who reads a chat): only on the chat's own agents and their files
 * folders. An agent qualifies when it already carries a grant of this chat (the chat gave it to its readers when it made it); a folder qualifies when it is the files folder of such an agent (it
 * grants that agent its home Edit). A host write labelled chat:X on anything else goes through the delegation check like anyone's.
 */
function hostWritesChatGrant(store: AccessStore, res: ResourceRec, source: string): boolean {
  const carries = (id: string): boolean =>
    [...store.grants.values()].some((g) => g.source === source && g.resource.id === id);
  if (res.type === "agent") return carries(res.id);
  if (res.type !== "folder") return false;
  // the agent's home grant on its own folder is written by the host with a fixed id (gnt_<agent id without agt_>home)
  return [...store.grants.values()].some(
    (g) =>
      g.resource.id === res.id &&
      g.subject.kind === "agent" &&
      g.id === `gnt_${g.subject.id.replace(/^agt_/, "")}home` &&
      carries(g.subject.id),
  );
}

/** A folder the host may open or close without Manage: the files folder of an agent a chat made (it holds that agent's home grant, and the agent carries a grant of a chat). */
function hostMayCloseFolder(store: AccessStore, res: ResourceRec): boolean {
  // the agent itself: one a chat made carries that chat's grants
  if (res.type === "agent")
    return [...store.grants.values()].some(
      (x) => x.resource.type === "agent" && x.resource.id === res.id && x.source?.startsWith("chat:") === true,
    );
  if (res.type !== "folder") return false;
  return [...store.grants.values()].some(
    (g) =>
      g.resource.id === res.id &&
      g.subject.kind === "agent" &&
      g.id === `gnt_${g.subject.id.replace(/^agt_/, "")}home` &&
      [...store.grants.values()].some(
        (x) => x.resource.type === "agent" && x.resource.id === g.subject.id && x.source?.startsWith("chat:") === true,
      ),
  );
}

/**
 * The clean-up of projects that turns a page made on its own into a project (modules/projects/handlers/folders.ts, adoptRecord), run by the server itself: no call of a person, an agent or another
 * module is it. It may read who that record and the folder that follows it are shared with, and give the people their first role on that folder unless somebody closed it. Nothing else.
 */
function adoptsPages(ctx: ShareCtx): boolean {
  const c = ctx as ShareCtx & { callerCap?: string; callerModule?: string };
  return isHostService(ctx.principal) && c.callerModule === "projects" && c.callerCap === ADOPT_JOB;
}
function folderOfAdoptedPage(ctx: ShareCtx, store: AccessStore, res: ResourceRec): boolean {
  return (
    res.type === "folder" &&
    adoptsPages(ctx) &&
    !!res.parentId &&
    store.resources.get(res.parentId)?.type === "record"
  );
}

/** The jobs of projects that make a chat for a project by themselves: three after the old one was erased for good (modules/projects/handlers/rechat.ts), one of them for what stopped half way, and the one that turns a page into a project. */
const ADOPT_JOB = "host.hook.periodic.projects.folder_backfill";
const NEW_CHAT_JOBS = new Set([
  "host.hook.consumer.projects.new_chat",
  "host.hook.call.projects.new_chats",
  "host.hook.periodic.projects.finish_begun",
  ADOPT_JOB,
]);
/** The first share of the chat such a job just made: the server made it, no person owns it and nobody was given it yet. From then on it carries the project's grant like any project chat. */
function firstShareOfNewChat(ctx: ShareCtx, store: AccessStore, res: ResourceRec): boolean {
  const c = ctx as ShareCtx & { callerCap?: string; callerModule?: string };
  return (
    res.type === "channel" &&
    c.callerModule === "projects" &&
    NEW_CHAT_JOBS.has(c.callerCap ?? "") &&
    (res.ownerId === null || res.ownerId === ctx.principal.id) &&
    ![...store.grants.values()].some((g) => g.resource.type === res.type && g.resource.id === res.id)
  );
}

/**
 * The host writing a project's roles is not a person delegating (a Space admin without Manage on the project changes a role through projects.members.set, which checked the right; the host then writes
 * the grants). It is only that for the project's own things: the grant carries source project:<id>, and the resource is project <id> itself, or one that already carries a grant of that same source
 * (the project's folder and channel, shared by the person who made the project). A host write labelled project:X on any other resource goes through the delegation check like anyone's.
 */
function hostWritesProjectGrant(
  ctx: ShareCtx,
  store: AccessStore,
  res: ResourceRec,
  source: string | undefined,
): boolean {
  if (isHostService(ctx.principal) && source?.startsWith("chat:")) return hostWritesChatGrant(store, res, source);
  // the host mirroring a record's own shares onto its folder (projects.record_folder): the people were vetted when the record was shared, and the maker keeps Manage, so the host needs no level of its own on a folder it just made
  if (isHostService(ctx.principal) && res.type === "folder" && /^projfolder(-maker)?:/.test(source ?? "")) return true;
  if (!isHostService(ctx.principal) || !source?.startsWith("project:")) return false;
  if (res.type === "project") return res.id === source.slice("project:".length);
  if (firstShareOfNewChat(ctx, store, res) || (folderOfAdoptedPage(ctx, store, res) && audienceOf(res) === "space")) return true;
  return [...store.grants.values()].some(
    (g) => g.source === source && g.resource.type === res.type && g.resource.id === res.id,
  );
}

type ShareInput = {
  resource: ResourceRef;
  subject: SubjectRef;
  level: Level;
  conditions?: Cond;
  source?: string;
  export?: boolean;
  reshare?: boolean;
};

/** Mine in the Vault is a private root (kernel authorize): a grant on anything in it opens nothing, so whoever would give one is told no. */
export function mineInVault(store: AccessStore, res: ResourceRec): string | null {
  if (res.type !== "vault_item" && res.type !== "vault_folder") return null;
  const root = store.snapshot().chain(res.id)?.at(-1);
  if (root?.type !== "vault_folder" || root.parent_id !== null || root.home !== undefined) return null;
  return `A Mine ${res.type === "vault_item" ? "item" : "folder"} is private. Only what is in a Shared folder can be shared.`;
}

/** Everything that can refuse a share, in one place: share() and the check made before anybody is asked for a yes (mayShare) both run it. Writes nothing. */
/** The same call, marked as working out a share: an agent asking to share a key is judged on what it holds in the Space, and a person still decides. */
const forSharing = (ctx: ShareCtx): ShareCtx => Object.assign(Object.create(ctx) as ShareCtx, { asksToShare: true });

function shareRules(of: ShareCtx, store: AccessStore, input: ShareInput) {
  const ctx = forSharing(of);
  const trace = ctx.trace.traceId;
  const res = resourceOf(ctx, store, input.resource);
  input = { ...input, level: agentLevel(res.type, input.level) }; // Can chat with is Can use
  // a person's Assistant (and an outside agent they connected) is theirs alone: nobody else can be given it, whatever the level
  if (res.type === "agent" && isPrivateAgent(store, res.id))
    raise(
      trace,
      "validation.precondition_failed",
      PRIVATE_AGENT_STAYS,
    );
  if (writesPrivateHome(store, res, input.subject, input.level))
    raise(trace, "validation.precondition_failed", PRIVATE_AGENT_FILES);
  checkSubject(ctx, store, input.subject);
  let cond = checkConditions(ctx, input.conditions);
  if (input.subject.kind === "link") cond = checkLink(ctx, store, res, input.subject, input.level, cond);
  const sameSource = input.source ?? undefined;
  const grant = [...store.grants.values()].find(
    (g) =>
      g.subject.kind === input.subject.kind &&
      g.subject.id === input.subject.id &&
      g.resource.type === res.type &&
      g.resource.id === res.id &&
      g.source === sameSource,
  );
  // a flag left out keeps what the grant had; a flag sent sets it
  for (const flag of ["export", "reshare"] as const) {
    const sent = input[flag] ?? input.conditions?.[flag];
    const kept = sent === undefined ? grant?.conditions[flag] === true : sent;
    if (kept) cond[flag] = true;
    else delete cond[flag];
  }
  assertFlags(ctx, store, res, cond, grant?.conditions);
  assertNarrower(ctx, store, res, cond);
  if (input.subject.kind === "group" && input.subject.id === EVERYONE)
    assertEveryone(ctx, store, res, input.level, grant);
  // the host writing a project's roles for the people it started with (projects.initial_roles, after project.created commits) is not a person delegating: the people it names were vetted when the project was made
  if (!hostWritesProjectGrant(ctx, store, res, sameSource))
    assertDelegation(ctx, store, res, input.subject, input.level, cond, grant?.id);
  // asked last, so only who could share it hears why
  const mine = mineInVault(store, res);
  // the one grant that does open something there: a single key, Use, given to an agent for its owner's own turns, which is what typing a key your agent asked for writes (vault requests)
  const forOwnTurns = res.type === "vault_item" && input.subject.kind === "agent" && input.level === "use" && input.source === `${THROUGH_AGENT}${actingId(ctx) ?? ctx.principal.id}`;
  if (mine && !forOwnTurns) raise(trace, "validation.precondition_failed", mine);
  return { res, level: input.level, cond, found: grant };
}

/** Could this caller make this share? Run before anybody is asked for a yes, and again as the person (host askable.ts). */
export function mayShare(ctx: ShareCtx, input: ShareInput): void {
  const store = storeOf(ctx);
  try {
    shareRules(ctx, store, input);
  } catch (e) {
    if ((e as { error?: { code?: string } }).error?.code !== "permission.no_grant") throw e;
    if (callerLevel(ctx, store, resourceOf(ctx, store, input.resource)) === null) throw e;
    raise(ctx.trace.traceId, "permission.no_grant", "You can not share this. Somebody who can edit it can.");
  }
}

export async function share(
  ctx: ShareCtx,
  input: {
    resource: ResourceRef;
    subject: SubjectRef;
    level: Level;
    conditions?: Cond;
    source?: string;
    idempotencyKey?: string;
    export?: boolean;
    reshare?: boolean;
    notify?: { message?: string };
  },
) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  const key = input.idempotencyKey ? `share:${ctx.principal.id}:${input.idempotencyKey}` : "";
  // a key means "this same request": its remembered answer stands only while the grant it made is still there. Once that grant was taken away, the same key shares again (the person was
  // removed and added back), instead of answering with a grant that no longer exists
  if (key) {
    const hit = ss.idem.get(key) as { grant?: { id?: string } } | undefined;
    if (hit) {
      if (!hit.grant?.id || store.grants.has(hit.grant.id)) return hit as { grant: GrantRec };
      ss.idem.delete(key);
    }
  }
  const wasFresh = isFresh(ctx, store, ss);
  const { res, level, cond, found } = shareRules(ctx, store, input);
  checkSpaceGiven(ctx as AccessCtx, store, res.type, input.subject);
  input = { ...input, level };
  let grant = found;
  const sameSource = input.source ?? undefined;
  const created = !grant;
  if (grant) {
    grant.level = input.level;
    grant.conditions = cond;
  } else {
    grant = {
      id: nid("gnt"),
      subject: { kind: input.subject.kind, id: input.subject.id },
      resource: { type: res.type, id: res.id },
      level: input.level,
      conditions: cond,
      by: ctx.principal.id,
      createdAt: ctx.now(),
    };
    if (sameSource) grant.source = sameSource;
    store.grants.set(grant.id, grant);
  }
  if (created) {
    const p: { grantId: string; subject: SubjectRef; resource: ResourceRef; level: Level; source?: string } = {
      grantId: grant.id,
      subject: grant.subject,
      resource: grant.resource,
      level: grant.level,
    };
    if (grant.source) p.source = grant.source;
    ctx.emit("grant.created", grant.id, p);
  }
  if (grant.subject.kind !== "link" && grant.subject.id !== res.ownerId) keepOwnerRow(ctx, store, res, grant.level);
  changedGrants(ctx, store);
  if (res.type === "folder")
    ctx.emit("folder.shared", res.id, { folderId: res.id, subject: grant.subject, level: grant.level, removed: false });
  // the sharer asked to tell the person: one notification and Inbox line, never for oneself
  if (
    input.notify !== undefined &&
    created &&
    grant.subject.kind === "person" &&
    grant.subject.id !== ctx.principal.id
  ) {
    const byName = store.principals.get(actingId(ctx) ?? ctx.principal.id)?.name ?? "Someone";
    const note = input.notify.message?.trim();
    ctx.emit("access.shared_with", grant.subject.id, {
      to: grant.subject.id,
      resource: grant.resource,
      level: grant.level,
      byName,
      title: titleOf(ss, res),
      ...(note ? { message: note } : {}),
    });
  }
  commit(ctx, store, ss, wasFresh, [res.id], false);
  const out = { grant: grantView(grant) };
  if (key) ss.idem.set(key, out);
  return out;
}

/**
 * What a Space Automation may send from (modules/automations/grants.ts). It runs as its own service, which holds nothing, so the person who presses Turn on or saves a send step gives it `use` on the
 * mailbox or number the step names and `view` on the Space, which every send reads for suppression and settings. A web request and a post that asks first name no sender and pass the Space itself: `view`, never more. A channel a post step names gets `use`, which the checker holds to posting (FOR_AUTOMATION). These are grant rows made by that person, audited, tagged with the source
 * automation:<id>. Only a person's press reaches this: an agent's save does not call it, and a nested call from anything but a person is refused. The person's own access is the ceiling, and it asks
 * for `use` where a share would ask for Manage, because a person who may send from a mailbox may have their own Automation send from it. A sender no step names any more loses its row.
 */
export async function automationSenders(
  ctx: ShareCtx,
  input: { automationId: string; give: ResourceRef[]; keep: ResourceRef[] },
) {
  requirePersonPressThrough(ctx, "A person gives an Automation its senders by turning it on.");
  const source = `automation:${input.automationId}`;
  const serviceId = `svc_${input.automationId.replace(/^aut_/, "")}`;
  const space: ResourceRef = { type: "space", id: ctx.space };
  const named = new Set([...input.give, ...input.keep].map((r) => r.id));
  const senders = input.give.filter((r) => r.type !== "space");
  const isSender = (r: ResourceRef) => r.type !== "space" && r.type !== "channel";
  // a channel is posted in without sight of the company. The Space passed by itself in `keep` only holds on to what an earlier press gave
  const sight = input.give.some((r) => r.type !== "channel") || input.keep.some(isSender);
  if (sight) named.add(space.id);
  const wanted: { resource: ResourceRef; level: Level }[] = [
    ...senders.map((resource) => ({ resource, level: "use" as Level })),
    ...(sight ? [{ resource: space, level: "view" as Level }] : []),
  ];
  // an open channel stores no level for somebody who may simply post there, so the door is asked, as it is when they post
  const also = (res: ResourceRec) =>
    res.type === "channel" && ctx.mayAll?.([ctx.principal.id], { perm: null, level: "use" }, { type: res.type, id: res.id }) === true;
  return serviceGrants(ctx, { source, serviceId, wanted, named, also });
}

/** The grant rows a person's press gives one service of its own, tagged with where they came from; a row from the same place that nothing names any more goes. The person's access is the ceiling. */
function serviceGrants(
  ctx: ShareCtx,
  o: {
    source: string;
    serviceId: string;
    wanted: { resource: ResourceRef; level: Level }[];
    named: Set<string>;
    /** a second way the person's own access may reach a thing, beside the level they hold on it */
    also?: (res: ResourceRec) => boolean;
  },
) {
  const trace = ctx.trace.traceId;
  const { source, serviceId, wanted, named } = o;
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const wasFresh = isFresh(ctx, store, ss);
  const gone = [...store.grants.values()].filter((g) => g.source === source && !named.has(g.resource.id));
  const roots = new Set<string>();
  for (const g of gone) {
    store.grants.delete(g.id);
    roots.add(g.resource.id);
    ctx.emit("grant.revoked", g.id, { grantId: g.id, subject: g.subject, resource: g.resource, reason: "unshared" });
  }
  const made: GrantRec[] = [];
  const refused: ResourceRef[] = [];
  for (const w of wanted) {
    const res = store.resources.get(w.resource.id);
    if (!res || !(atLeast(res.type, callerLevel(ctx, store, res), w.level) || o.also?.(res))) {
      refused.push(w.resource);
      continue;
    }
    if ([...store.grants.values()].some((g) => g.source === source && g.resource.id === res.id)) continue;
    const grant: GrantRec = {
      id: nid("gnt"),
      subject: { kind: "service", id: serviceId },
      resource: { type: res.type, id: res.id },
      level: w.level,
      conditions: {},
      by: ctx.principal.id,
      createdAt: ctx.now(),
      source,
    };
    store.grants.set(grant.id, grant);
    roots.add(res.id);
    ctx.emit("grant.created", grant.id, {
      grantId: grant.id,
      subject: grant.subject,
      resource: grant.resource,
      level: grant.level,
      source,
    });
    made.push(grant);
  }
  if (made.length > 0 || gone.length > 0) {
    changed(ctx, store, "assignment");
    commit(ctx, store, ss, wasFresh, [...roots], false);
  }
  return { granted: made.map(grantView), revoked: gone.length, refused };
}

/** What a TV may see: `view` on each list its slides are counted from, given by the admin who let it in or changed the slides (modules/tv/handlers/lists.ts). Never the Space: that opens every open list. */
export async function tvLists(ctx: ShareCtx, input: { screenId: string; lists: string[] }) {
  requirePersonPressThrough(ctx, "A person gives a TV its lists by letting it in or changing its slides.");
  // a TV shows the whole room, so a list closed to the people added is never on one
  const known = storeOf(ctx).resources;
  const lists = input.lists.filter((id) => {
    const res = known.get(id);
    return !res || audienceOf(res) === "space";
  });
  const wanted = lists.map((id) => ({ resource: { type: "record_type" as const, id }, level: "view" as Level }));
  return serviceGrants(ctx, {
    also: (res) => readsList(ctx, res),
    source: `tv:${input.screenId}`,
    serviceId: tvService(input.screenId),
    wanted,
    named: new Set(lists),
  });
}

/** May the person open this list? Asked of the kernel as the records door asks it: a role that reads every record opens a list with no grant on the list itself. */
function readsList(ctx: ShareCtx, list: ResourceRec): boolean {
  return ctx.mayAll?.([ctx.principal.id], { perm: null, level: "view" }, { type: list.type, id: list.id }) === true;
}

function requirePersonPressThrough(ctx: ShareCtx, message: string): void {
  if (
    ((ctx as { depth?: number }).depth ?? 0) === 0 ||
    (ctx as { forwarded?: boolean }).forwarded === true ||
    ctx.principal.kind !== "person"
  )
    raise(ctx.trace.traceId, "permission.role_lacks_permission", message);
}


/** May this caller take this grant away: Manage on the resource, or the person who gave it and still holds Edit. */
/**
 * The maker's reach as a row of its own (owner rule, 14 Nov 2026: what an agent makes for a person is theirs, and they stay in control of who can use it). An agent that made a thing for its person, who still owns
 * it, can use it with no grant: the access kernel says so from `made_by`/`made_for` on the resource. This row shows that reach in the thing's sharing list ("made this for you"), at the level the reach gives, and
 * is removed like any share: removing it clears `made_by` at once and the agent is refused like any other agent. It writes no grant. Vault items, mailboxes and the other kinds the kernel never gives this reach
 * to are not listed, since there is none.
 */
export const MADE_ROW_PREFIX = "gnt_made";
/** The row's id carries the resource's id, losslessly (its bytes in hex), so it can be turned back into the one resource it names: no hash to collide and no scan of the store. */
export const madeRowId = (resourceId: string): string =>
  `${MADE_ROW_PREFIX}${Buffer.from(resourceId, "utf8").toString("hex")}`;
const resourceOfMadeRow = (id: string): string | null => {
  const hex = id.slice(MADE_ROW_PREFIX.length);
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return null;
  return Buffer.from(hex, "hex").toString("utf8");
};
function madeRow(store: AccessStore, res: ResourceRec): GrantRec | null {
  const by = res.row?.["madeBy"],
    forWhom = res.row?.["madeFor"];
  if (typeof by !== "string" || res.ownerId === null || forWhom !== res.ownerId || MADE_FOR_PERSON_NOT.has(res.type))
    return null;
  if (!store.principals.has(by)) return null;
  return {
    id: madeRowId(res.id),
    subject: { kind: "agent", id: by },
    resource: { type: res.type, id: res.id },
    level: "edit",
    conditions: {},
    by: res.ownerId,
    source: "made_by",
    createdAt: 0,
  };
}

function mayRemove(ctx: ShareCtx, store: AccessStore, g: GrantRec): boolean {
  // the host taking back a project role it wrote (a Space admin removed the person through projects.members.remove, which checked the right): only a grant that carries a project source
  if (isHostService(ctx.principal) && g.source?.startsWith("project:")) return true;
  // the host taking back what a chat membership gave (grants tagged chat:<thread>) when the person or agent leaves or is taken out (host/src/daemon/daemon.ts CHAT_LEAVES)
  if (isHostService(ctx.principal) && g.source?.startsWith("chat:")) return true;
  // the host taking back the copy it made of a record's shares and lead on that record's folder (modules/projects/handlers/folders.ts syncAccess), as it may write it. On a folder, and not the maker's own grant
  if (isHostService(ctx.principal) && g.resource.type === "folder" && g.source?.startsWith("projfolder:")) return true;
  // the host taking back what a goal gave on its folder (tagged goal:<id> and goal:<id>:mention), when the goal moves to a folder of its own (modules/goals/handlers/shared-folder.ts). On a folder, and nothing else
  if (isHostService(ctx.principal) && g.resource.type === "folder" && g.source?.startsWith("goal:")) return true;
  // the host taking back what an invite, or being added to that channel, gave a guest on a channel they are no longer in (modules/chat/handlers/guest-out.ts): a person's access, on a channel, and nothing else
  if (
    isHostService(ctx.principal) &&
    g.resource.type === "channel" &&
    g.subject.kind === "person" &&
    (g.source?.startsWith("invite:") || g.source === `channel:${g.resource.id}`)
  )
    return true;
  if (g.resource.id === "*") return !!store.snapshot().info(ctx.principal.id)?.perms.has("access.manage");
  const res = store.resources.get(g.resource.id);
  if (!res) return !!store.snapshot().info(ctx.principal.id)?.perms.has("access.manage");
  if (notTheirsToShare(ctx, store, res)) return false;
  const have = callerLevel(ctx, store, res);
  if (atLeast(res.type, have, "manage")) return true;
  return g.by === ctx.principal.id && atLeast(res.type, have, "edit");
}

type UnshareInput = { grantId?: string; resource?: ResourceRef; subject?: SubjectRef; source?: string };

/** The rows an unshare would take away, refused when the caller may not: unshare() and mayUnshare both run it. Writes nothing. */
function unshareRules(of: ShareCtx, store: AccessStore, input: UnshareInput) {
  const ctx = forSharing(of);
  const trace = ctx.trace.traceId;
  if (!input.grantId && !input.resource && !input.source)
    raise(trace, "validation.bad_input", "name a grant, a resource or a source");
  let doomed: GrantRec[];
  // the maker's reach, listed as a row of its own: named by its id (the sheet's unshare), or by the agent on the thing
  const made: GrantRec[] = [];
  if (input.grantId?.startsWith(MADE_ROW_PREFIX)) {
    const named = resourceOfMadeRow(input.grantId);
    const res = named === null ? undefined : store.resources.get(named);
    const row = res ? madeRow(store, res) : null;
    if (!row || row.id !== input.grantId) raise(trace, "validation.not_found", "no such grant");
    made.push(row!);
  }
  if (input.grantId && made.length === 0) {
    const g = store.grants.get(input.grantId);
    if (!g) raise(trace, "validation.not_found", "no such grant");
    doomed = [g];
  } else if (input.grantId) {
    doomed = [];
  } else {
    doomed = [...store.grants.values()].filter((g) => {
      if (input.resource && (g.resource.type !== input.resource.type || g.resource.id !== input.resource.id))
        return false;
      if (input.subject && (g.subject.kind !== input.subject.kind || g.subject.id !== input.subject.id)) return false;
      if (input.source !== undefined && g.source !== input.source) return false;
      return true;
    });
  }
  // an agent's share taken away from a thing it made, or the agent named on it, takes the made-by reach with it: one row, one removal
  if (!input.grantId?.startsWith(MADE_ROW_PREFIX)) {
    const seen = new Set<string>();
    for (const g of doomed) {
      if (g.subject.kind !== "agent" || g.resource.id === "*" || seen.has(g.resource.id)) continue;
      seen.add(g.resource.id);
      const res = store.resources.get(g.resource.id);
      const row = res ? madeRow(store, res) : null;
      if (row && row.subject.id === g.subject.id) made.push(row);
    }
    if (input.resource && input.subject?.kind === "agent" && !seen.has(input.resource.id)) {
      const res = store.resources.get(input.resource.id);
      const row = res ? madeRow(store, res) : null;
      if (row && row.subject.id === input.subject.id) made.push(row);
    }
  }
  doomed = doomed.filter((g) => !isOwnersOwn(store, g));
  const kept = [...doomed, ...made].filter((g) => !mayRemove(ctx, store, g));
  if (kept.length > 0) {
    // on things the caller can not see, the answer is the one a thing that is not there gets: a refusal would tell that it is. The server itself is always told no.
    const seen = isTrustedService(ctx.principal) || kept.some((g) => {
      const res = store.resources.get(g.resource.id);
      return g.resource.id === "*" || (res !== undefined && callerLevel(ctx, store, res) !== null);
    });
    if (seen) raise(trace, "permission.no_grant", "removing this access needs Manage on it");
    if (input.grantId) raise(trace, "validation.not_found", "no such grant");
    doomed = doomed.filter((g) => !kept.includes(g));
    made.splice(0, made.length, ...made.filter((g) => !kept.includes(g)));
  }
  return { doomed, made };
}

export function mayUnshare(ctx: ShareCtx, input: UnshareInput): void {
  const { doomed, made } = unshareRules(ctx, storeOf(ctx), input);
  // nothing this caller could remove: no question for it. The same answer for what they can not see and what is not there. An agent short of the right is then tried as its person (host askable.ts)
  if (doomed.length === 0 && made.length === 0) raise(ctx.trace.traceId, "permission.not_found", "there is no such access to remove");
}

export async function unshare(
  ctx: ShareCtx,
  input: { grantId?: string; resource?: ResourceRef; subject?: SubjectRef; source?: string },
) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  const { doomed, made } = unshareRules(ctx, store, input);
  if (doomed.length === 0 && made.length === 0) return { revoked: 0 };
  // taking a maker's reach away changes a resource too, which the kept store's view does not allow: run again on a store of its own
  if (made.length && store.isGrantView) throw new NeedFullStore();
  const wasFresh = isFresh(ctx, store, ss);
  const roots = new Set<string>();
  for (const m of made) {
    clearMadeBy(store, m.resource.id);
    roots.add(m.resource.id);
    ctx.emit("grant.revoked", m.id, { grantId: m.id, subject: m.subject, resource: m.resource, reason: "unshared" });
  }
  for (const g of doomed) {
    store.grants.delete(g.id);
    if (g.resource.id !== "*") roots.add(g.resource.id);
    ctx.emit("grant.revoked", g.id, { grantId: g.id, subject: g.subject, resource: g.resource, reason: "unshared" });
  }
  // a record share that goes takes its copy on the record's folder with it, in this call
  for (const g of doomed)
    if (g.resource.type === "record")
      for (const f of followRecordShare(ctx, store, g.resource.id, g.subject)) roots.add(f);
  if (made.length) changed(ctx, store, "assignment");
  else changedGrants(ctx, store);
  for (const g of doomed) {
    if (g.resource.type === "folder")
      ctx.emit("folder.shared", g.resource.id, { folderId: g.resource.id, subject: g.subject, removed: true });
  }
  const typeWide = doomed.some((g) => g.resource.id === "*");
  commit(ctx, store, ss, wasFresh && !typeWide, [...roots], false);
  return { revoked: doomed.length + made.length };
}

/**
 * The people who may decide a request about a resource: every active person who holds Manage on it, through ownership, a grant, a group or a role. Unlike shares_of this does not need the caller
 * to see the resource: an agent asking for a key it cannot reach must still be able to find who decides. It returns person ids and nothing about the grants.
 */
export async function deciders(ctx: ShareCtx, input: { resource: ResourceRef }): Promise<{ people: string[] }> {
  const store = storeOf(ctx);
  const res = resourceOf(ctx, store, input.resource);
  const now = ctx.now();
  // an admin manages the Space through the role, which only the snapshot the host decides with holds; a single thing keeps its own managers, so an admin is not asked about every folder
  const snap = res.type === "space" ? decisionSnapshot(store) : store.snapshot();
  const people = [...store.principals.values()]
    .filter(
      (p) =>
        p.kind === "person" && p.status === "active" && atLeast(res.type, levelFor(store, p.id, res, now, undefined, snap), "manage"),
    )
    .map((p) => p.id)
    .sort();
  return { people };
}

/** Whether the Everyone group holds an agent: one yes or no and nothing about the grants. A private agent and one that never was are both no. */
export async function companyHolds(ctx: ShareCtx, input: { agentId: string }): Promise<{ holds: boolean }> {
  const store = storeOf(ctx);
  const now = ctx.now();
  const holds =
    !isPrivateAgent(store, input.agentId) &&
    [...store.grants.values()].some(
      (g) =>
        g.subject.kind === "group" &&
        g.subject.id === EVERYONE &&
        g.resource.type === "agent" &&
        g.resource.id === input.agentId &&
        !g.conditions.narrower &&
        (g.conditions.expiresAt === undefined || g.conditions.expiresAt > now),
    );
  return { holds };
}

/** Someone else's private agent: their Assistant or an outside agent they connected. Only its own person sees it listed. */
function hiddenAgent(ctx: ShareCtx, store: AccessStore, agentId: string): boolean {
  if (!isPrivateAgent(store, agentId)) return false;
  const owner = store.principals.get(agentId)?.owner;
  const me = actingId(ctx) ?? ctx.principal.id;
  return owner !== me;
}

export async function sharesOf(ctx: ShareCtx, input: { resource: ResourceRef }) {
  const store = storeOf(ctx);
  const res = resourceOf(ctx, store, input.resource);
  const limits = limitsProject(ctx, store, res);
  if (!limits && !(res.type === "record" && adoptsPages(ctx)) && !folderOfAdoptedPage(ctx, store, res)) must(ctx, store, res, "view", "listing shares");
  const snap = store.snapshot();
  const chain = snap.chain(res.id) ?? [];
  const ids = new Set(chain.map((c) => c.id));
  const shares: { grant: ReturnType<typeof grantView>; through: "direct" | "group" | "role" | "folder" | "owner" }[] =
    [];
  if (res.ownerId) {
    shares.push({
      grant: {
        id: `gnt_owner${fnv(res.id)}`,
        subject: { kind: "person", id: res.ownerId },
        resource: { type: res.type, id: res.id },
        level: "manage",
        conditions: {},
        by: res.ownerId,
        createdAt: 0,
      },
      through: "owner",
    });
  }
  const now = ctx.now();
  const all = [...store.grants.values()].filter((g) =>
    g.resource.id === "*" ? g.resource.type === res.type : ids.has(g.resource.id),
  );
  // the maker's reach is one row: the agent's own share of this thing when it has one, else the made-by row
  const made = madeRow(store, res);
  if (
    made &&
    !hiddenAgent(ctx, store, made.subject.id) &&
    !all.some((g) => g.resource.id === res.id && g.subject.kind === "agent" && g.subject.id === made.subject.id)
  )
    shares.push({ grant: grantView(made), through: "direct" });
  all.sort((a, b) => (a.id < b.id ? -1 : 1));
  const narrowSnap = store.snapshot();
  // what somebody holds on the whole Space does not reach an agent a person keeps to themselves (kernel authorize), so it is not listed there
  const agentAt = chain.findIndex((c, i) => c.type === "agent" && chain[i + 1]?.type === "space");
  const closedAtSpace = agentAt >= 0 && !snap.openToEveryone(chain[agentAt]!.id, now);
  for (const g of all) {
    if (closedAtSpace && g.resource.type === "space") continue;
    if (g.source?.startsWith(OWNER_SOURCE) && g.subject.id === res.ownerId) continue;
    // a narrowing is not access: it is listed as a limit, never as someone who has access, and a person it keeps out is not shown as having access
    if (g.conditions.narrower) continue;
    if (g.subject.kind === "person" && narrowSnap.hasNarrowers() && narrowSnap.narrowedOut(res.id, g.subject.id)) continue;
    if (g.conditions.expiresAt !== undefined && g.conditions.expiresAt <= now) continue;
    // an item never lists itself, and nobody sees another person's private agent (an Assistant, an outside agent) by name
    if (g.subject.kind === "agent" && (g.subject.id === res.id || hiddenAgent(ctx, store, g.subject.id))) continue;
    const ancestor = g.resource.id !== "*" && g.resource.id !== res.id;
    const through = ancestor
      ? "folder"
      : g.subject.kind === "group"
        ? "group"
        : g.subject.kind === "role"
          ? "role"
          : "direct";
    // the maker's grant is always written (it must not depend on what the agent's role gives today), and the list shows each subject once: it is hidden while another grant of that subject already gives the same or more
    if (
      g.source?.startsWith("made-by:") &&
      all.some(
        (o) =>
          o !== g &&
          !o.source?.startsWith("made-by:") &&
          o.subject.kind === g.subject.kind &&
          o.subject.id === g.subject.id &&
          atLeast(res.type, o.level, g.level),
      )
    )
      continue;
    shares.push({ grant: grantView(g), through });
  }
  const mine = limits ? "manage" : (callerLevel(ctx, store, res) ?? undefined);
  const agentsCanCall = res.type === "agent" ? res.row?.["agentsCanCall"] !== false : undefined;
  if (!RECORDS.has(res.type)) {
    // a Files folder that follows its record says which one (the real signal, read from the access store that audience_set follows writes; files.folder.get's parent is the Files tree's own)
    // shown only to a caller who may view that record: a viewer of the folder alone learns nothing of the record
    const parent = res.type === "folder" && res.parentId !== null ? store.resources.get(res.parentId) : undefined;
    const follows = parent?.type === "record" && callerLevel(ctx, store, parent) !== null ? parent.id : undefined;
    return {
      shares,
      ...(mine ? { mine } : {}),
      ...(agentsCanCall === undefined ? {} : { agentsCanCall }),
      ...(res.type === "agent" && othersWrite(store, res.id) ? { othersWrite: true } : {}),
      ...(follows ? { inherits: follows } : {}),
      // who a Files folder is open to (the record or the Space follows by default; "added" once it is closed to the people added)
      ...(res.type === "folder" ? { audience: audienceOf(res) } : {}),
      // whether the caller may pass it on, which is also what moving it out of an agent's own folder asks
      ...(res.type === "folder" || res.type === "file" ? { can: rightsOf(ctx, store, res) } : {}),
    };
  }
  const audience = audienceOf(res);
  const out: {
    shares: typeof shares;
    mine?: Level;
    audience: Audience;
    exporters: Exporters;
    inherits?: string;
    outside?: boolean;
    can: Rights;
  } = {
    shares,
    ...(mine ? { mine } : {}),
    audience,
    exporters: exportersOf(store, res),
    can: { ...rightsOf(ctx, store, res), ...(limits ? { manage: true } : {}) },
  };
  if (res.type === "record_type") out.outside = res.row?.["outside"] === true;
  // a record follows its type until it is cut off from it
  if (
    res.type === "record" &&
    audience === "space" &&
    res.parentId !== null &&
    store.resources.get(res.parentId)?.type === "record_type"
  )
    out.inherits = res.parentId;
  return out;
}

// ---- who a record type or a record is open to ---------------------------------------------------------------------------

export type Audience = "space" | "added" | "me";
export type Exporters = "admins" | "viewers" | "chosen";
/** Grants an audience choice made for itself: the admins who keep a type that is only for people added, or the person who made a record only theirs. */
const AUDIENCE_SOURCE = "audience";
const KEEPERS = ["rol_owner", "rol_admin"] as const;

/**
 * A Space Owner or Admin sees who a project is open to and limits it, also while the project is open to the Space. A built-in role's Manage is on the snapshot the server decides with and not on the
 * store's own, which callerLevel reads, so it is asked for here and nowhere else: a person pressing for themselves, on the record a project follows (only the host makes a project follow one).
 */
function limitsProject(ctx: ShareCtx, store: AccessStore, res: ResourceRec): boolean {
  if (ctx.principal.kind !== "person" || actingId(ctx) !== undefined || res.type !== "record") return false;
  if (![...store.resources.values()].some((r) => r.type === "project" && r.parentId === res.id)) return false;
  return atLeast(res.type, levelFor(store, ctx.principal.id, res, ctx.now(), undefined, decisionSnapshot(store)), "manage");
}

export interface Rights {
  manage: boolean;
  edit: boolean;
  share: boolean;
  export: boolean;
}
/** What the caller may do with a record type or a record, so the app draws the Share and Export buttons only for those who can. */
function rightsOf(ctx: ShareCtx, store: AccessStore, res: ResourceRec): Rights {
  const have = callerLevel(ctx, store, res);
  return {
    manage: atLeast(res.type, have, "manage"),
    edit: atLeast(res.type, have, "edit"),
    share: have !== null && atLeast(res.type, have, "edit") && mayShareOn(ctx, store, res, have),
    export: have !== null && mayExport(ctx, store, res),
  };
}

function audienceOf(res: ResourceRec): Audience {
  const a = res.row?.["audience"];
  return a === "added" || a === "me" ? a : "space";
}

function exportersOf(store: AccessStore, res: ResourceRec): Exporters {
  if (res.row?.["exportViewers"] === true) return "viewers";
  if (res.row?.["exportChosen"] === true) return "chosen";
  for (const g of store.grants.values()) if (g.resource.id === res.id && g.conditions.export === true) return "chosen";
  return "admins";
}

/**
 * A share on a record was taken away or lowered: the copy of it the projects module made on the record's Files folder (source projfolder:<recordId>, modules/projects/handlers/folders.ts
 * syncAccess) follows in the same call, so the person cannot keep the folder after losing the record. The copy keeps at most the highest level the same subject still holds directly on the record;
 * with nothing left there it goes. Answers the folders it changed.
 */
const MIRROR_ORDER = ["view", "use", "edit", "manage"];
function followRecordShare(ctx: ShareCtx, store: AccessStore, recordId: string, subject: SubjectRef): string[] {
  const source = `projfolder:${recordId}`;
  const left = [...store.grants.values()].filter(
    (g) =>
      g.resource.type === "record" &&
      g.resource.id === recordId &&
      g.subject.kind === subject.kind &&
      g.subject.id === subject.id,
  );
  const keep = left.reduce((m, g) => Math.max(m, MIRROR_ORDER.indexOf(g.level)), -1);
  const touched: string[] = [];
  for (const g of [...store.grants.values()]) {
    if (
      g.source !== source ||
      g.resource.type !== "folder" ||
      g.subject.kind !== subject.kind ||
      g.subject.id !== subject.id
    )
      continue;
    if (keep < 0) {
      dropGrant(ctx, store, g);
      touched.push(g.resource.id);
      continue;
    }
    if (MIRROR_ORDER.indexOf(g.level) > keep) {
      const level = MIRROR_ORDER[keep] as Level;
      store.grants.set(g.id, { ...g, level });
      ctx.emit("grant.updated", g.id, { grantId: g.id, level });
      touched.push(g.resource.id);
    }
  }
  return touched;
}

function dropGrant(ctx: ShareCtx, store: AccessStore, g: GrantRec): void {
  store.grants.delete(g.id);
  ctx.emit("grant.revoked", g.id, { grantId: g.id, subject: g.subject, resource: g.resource, reason: "unshared" });
}

function addGrant(ctx: ShareCtx, store: AccessStore, res: ResourceRec, subject: SubjectRef, level: Level): void {
  const g: GrantRec = {
    id: nid("gnt"),
    subject,
    resource: { type: res.type, id: res.id },
    level,
    conditions: {},
    by: ctx.principal.id,
    source: AUDIENCE_SOURCE,
    createdAt: ctx.now(),
  };
  store.grants.set(g.id, g);
  ctx.emit("grant.created", g.id, {
    grantId: g.id,
    subject: g.subject,
    resource: g.resource,
    level: g.level,
    source: AUDIENCE_SOURCE,
  });
}

export async function audienceSet(
  ctx: ShareCtx,
  input: { resource: ResourceRef; audience?: Audience; exporters?: Exporters; outside?: boolean; follows?: string },
  opts?: { hostNarrow?: boolean },
) {
  await settleForWriter(ctx as AccessCtx);
  await primeStore(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  const res = resourceOf(ctx, store, input.resource);
  if (input.follows !== undefined) {
    // a record's Files folder hangs under the record, so it is open to exactly who may see the record, and goes with it when the record is set apart
    // a project follows its record too, so a record page closed to the people added closes the project with it; only the host makes a project follow (projects module)
    if (res.type !== "folder" && !(res.type === "project" && isHostOwnService(ctx.principal)))
      raise(trace, "validation.bad_input", "only a Files folder can follow a record");
    const rec = store.resources.get(input.follows);
    if (!rec || rec.type !== "record") raise(trace, "validation.not_found", "no such record");
    // the host's own sweeps (svc_host and the host's other own services, by name) bring old folders in line; any other caller, a tenant's service included, needs Manage on the folder like everyone else
    if (!isHostOwnService(ctx.principal)) must(ctx, store, res, "manage", "attaching the folder to its record");
    // a person chose who this folder is open to (audience_set by someone with Manage): the host's own sweep and re-attach never undo that choice
    if (isHostOwnService(ctx.principal) && res.row?.["audienceChosen"] === true)
      return { audience: audienceOf(res), exporters: "admins" as Exporters, outside: false };
    // a folder already under that record, with no choice of audience to undo, is asked to be what it is: nothing changes, so nothing is written and the access state does not move (the host's
    // folder sweep asks this of every record folder every 10 minutes, and each ask moved every person's access stamp, so every device of a firm rescanned every row from nothing)
    if (res.parentId === rec.id && res.row?.["audienceChosen"] !== true)
      return { audience: "space" as Audience, exporters: "admins" as Exporters, outside: false };
    const wasFresh = isFresh(ctx, store, ss);
    // a manager who makes the folder follow its record has chosen to follow: an earlier choice of audience no longer stands
    if (res.row?.["audienceChosen"] === true) {
      const { audienceChosen: _gone, ...rest } = res.row;
      if (Object.keys(rest).length > 0) res.row = rest;
      else delete res.row;
    }
    res.parentId = rec.id;
    const off = offShelves(ctx, store, ss);
    const writes = changedResources(ctx, store, [res.id, ...off]);
    commit(ctx, store, ss, wasFresh, [res.id, ...off], off.length > 0, true);
    keepWarm(ctx as AccessCtx, store, writes, [res.id, ...off]);
    return { audience: "space" as Audience, exporters: "admins" as Exporters, outside: false };
  }
  // A folder too, with Only people added or the whole Space, never Only me: the files folder of an agent a private chat made follows that chat (modules/chat/handlers/owned.ts), cut off from
  // the Space so the Space roles do not reach it, open to the chat's readers by grants, its owner, and the Space's owners and admins (KEEPERS) as a record only for people added is.
  // a folder, or an agent a private chat made (owner decision, 12 Nov 2026): cut off from the Space as a record only for people added is, so the Space roles do not reach it; the chat's readers
  // hold it by grants of the chat's source, its owner keeps it, and the Space's owners and admins keep Manage of a folder (KEEPERS), never of an agent. An agent nobody may see reads as one that does not exist (host invoke)
  const folder = res.type === "folder" || res.type === "agent";
  if (!RECORDS.has(res.type) && !folder)
    raise(trace, "validation.bad_input", "who it is open to is set on a record type, a record, a folder or an agent");
  if (folder && (input.audience === "me" || input.exporters !== undefined || input.outside !== undefined))
    raise(trace, "validation.bad_input", "a folder or an agent is open to the Space or only to people added");
  // the host's own no-op (the sweep over an agent an open channel made, already open) needs nothing: the host is no outsider
  if (folder && isHostService(ctx.principal) && input.audience !== undefined && input.audience === audienceOf(res))
    return { audience: audienceOf(res), exporters: "admins" as Exporters, outside: false };
  // the host's own sweep brings a chat's own agents and their folders in line with their chats: without Manage only on those (hostMayCloseFolder), never on any other folder or agent
  if (
    !(folder && isHostService(ctx.principal) && hostMayCloseFolder(store, res)) &&
    !(opts?.hostNarrow === true && res.type === "folder")
  ) {
    const limits = (input.audience === "added" || input.audience === "space") && limitsProject(ctx, store, res);
    if (!limits) must(ctx, store, res, "manage", "changing who it is open to");
    // Only people added keeps the Owners and Admins (KEEPERS): somebody who manages through another role would shut themselves out of it
    else if (input.audience === "added" && callerLevel(ctx, store, res) === null && !store.rolesOf(ctx.principal.id).some((r) => (KEEPERS as readonly string[]).includes(r)))
      raise(trace, "permission.no_grant", "Only an Owner or an Admin can limit this. With your role you would lose it yourself.");
  }
  if (input.audience !== undefined && notTheirsToShare(ctx, store, res))
    raise(trace, "permission.no_grant", ONLY_ITS_PERSON);
  // a person's own press on a folder's audience (not an agent's, a service's or another capability's call on their behalf) is a choice the host's self-heal never undoes: recorded before anything else, so asking
  // again for what it already is counts too
  if (
    res.type === "folder" &&
    input.audience !== undefined &&
    isOwnPress(ctx as never) &&
    ctx.depth === 0 &&
    res.row?.["audienceChosen"] !== true
  ) {
    res.row = { ...(res.row ?? {}), audienceChosen: true };
    changed(ctx as AccessCtx, store, "assignment");
    commit(ctx as AccessCtx, store, ss, false, [res.id], false);
  }
  // asking a folder or an agent to be what it already is changes nothing: answered quietly, but only after the rights check, so it tells an outsider nothing (an agent an open channel made:
  // its folder is open to the Space from the start, and the maker's own followHome asks for that)
  if (folder && input.audience !== undefined && input.audience === audienceOf(res))
    return { audience: audienceOf(res), exporters: "admins" as Exporters, outside: false };
  if ((input.exporters !== undefined || input.outside !== undefined) && res.type !== "record_type")
    raise(trace, "validation.bad_input", "who may export and links outside the Space are set on the record type");
  const wasFresh = isFresh(ctx, store, ss);
  const row: Record<string, unknown> = { ...(res.row ?? {}) };
  if (input.audience !== undefined) {
    for (const g of [...store.grants.values()])
      if (g.resource.id === res.id && g.source === AUDIENCE_SOURCE) dropGrant(ctx, store, g);
    if (input.audience === "space") delete row["audience"];
    else {
      row["audience"] = input.audience;
      // closing a thing takes it off every TV: what a TV shows, the whole room sees
      for (const g of [...store.grants.values()])
        if (g.resource.id === res.id && g.source?.startsWith("tv:")) dropGrant(ctx, store, g);
    }

    // an agent for some people only, and a private agent's folder, never get the admins to keep them
    if (input.audience === "added" && res.type !== "agent" && !privateHome(store, res))
      for (const role of KEEPERS)
        if (store.roles.has(role)) addGrant(ctx, store, res, { kind: "role", id: role }, "manage");
    // a record only for me stays with whoever set it, even when someone else made it
    if (input.audience === "me" && res.ownerId !== ctx.principal.id)
      addGrant(ctx, store, res, { kind: "person", id: ctx.principal.id }, "manage");
  }
  if (input.exporters !== undefined) {
    // chosen people is a choice of its own, so it holds before anyone is chosen
    if (input.exporters === "viewers") row["exportViewers"] = true;
    else delete row["exportViewers"];
    if (input.exporters === "chosen") row["exportChosen"] = true;
    else delete row["exportChosen"];
    if (input.exporters === "admins") {
      for (const g of store.grants.values())
        if (g.resource.id === res.id && g.conditions.export) {
          delete g.conditions.export; // the flag is a field of the grant the module already holds; access.changed below tells everyone
        }
    }
  }
  if (input.outside !== undefined) {
    if (input.outside) row["outside"] = true;
    else delete row["outside"];
  }
  if (Object.keys(row).length > 0) res.row = row;
  else delete res.row;
  const off = offShelves(ctx, store, ss);
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [res.id, ...off], off.length > 0);
  return { audience: audienceOf(res), exporters: exportersOf(store, res), outside: res.row?.["outside"] === true };
}

/** The owner hands an item to another active person. The previous owner keeps Manage as a grant of their own, so handing it over never locks them out. */
export async function makeOwner(ctx: ShareCtx, input: { resource: ResourceRef; personId: string }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  if (ctx.principal.kind !== "person") raise(trace, "permission.no_grant", "Only a person hands over ownership.");
  const res = resourceOf(ctx, store, input.resource);
  if (res.ownerId !== ctx.principal.id) raise(trace, "permission.no_grant", "Only the owner hands this over.");
  const to = store.principals.get(input.personId);
  if (!to || to.kind !== "person" || to.status !== "active")
    raise(trace, "validation.bad_input", "Pick an active person in this Space.");
  if (input.personId === ctx.principal.id) raise(trace, "validation.bad_input", "It is already yours.");
  if (writesPrivateHome(store, res, { kind: "person", id: input.personId }, "manage")) raise(trace, "permission.not_contained", PRIVATE_AGENT_FILES);
  checkSpaceGiven(ctx as AccessCtx, store, res.type, { kind: "person", id: input.personId });
  const wasFresh = isFresh(ctx, store, ss);
  const from = res.ownerId;
  // whatever the new owner held directly on it is now the owner's, so those grants go
  for (const g of [...store.grants.values()])
    if (
      g.resource.id === res.id &&
      g.subject.kind === "person" &&
      g.subject.id === input.personId &&
      g.source === undefined
    )
      dropGrant(ctx, store, g);
  // the old owner's own row goes with the ownership; the new owner gets one below
  for (const g of [...store.grants.values()]) if (g.resource.id === res.id && g.source === OWNER_SOURCE + res.id) dropGrant(ctx, store, g);
  res.ownerId = input.personId;
  // handed to a person: theirs, no longer the Space's (the host's mark goes, so a Space transfer leaves it)
  if (res.row?.["spaceOwned"] === true) {
    const { spaceOwned: _m, ...rest } = res.row;
    void _m;
    if (Object.keys(rest).length) res.row = rest;
    else delete res.row;
  }
  if (from) {
    const g: GrantRec = {
      id: nid("gnt"),
      subject: { kind: "person", id: from },
      resource: { type: res.type, id: res.id },
      level: "manage",
      conditions: {},
      by: ctx.principal.id,
      createdAt: ctx.now(),
    };
    store.grants.set(g.id, g);
    ctx.emit("grant.created", g.id, { grantId: g.id, subject: g.subject, resource: g.resource, level: g.level });
    keepOwnerRow(ctx, store, res, "manage");
  }
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [res.id], false);
  return { ok: true };
}

/** Whether other agents may hand work to this agent. On unless a person turned it Off. */
export async function agentsCanCallGet(ctx: ShareCtx, input: { agentId: string }) {
  const store = storeOf(ctx);
  const res = store.resources.get(input.agentId);
  if (!res || res.type !== "agent") raise(ctx.trace.traceId, "validation.not_found", "no such agent");
  return { on: res.row?.["agentsCanCall"] !== false };
}

/** A person with Manage on the agent turns calls from other agents On or Off. An agent never does. */
export async function agentsCanCallSet(ctx: ShareCtx, input: { agentId: string; on: boolean }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  if (ctx.principal.kind !== "person" || (actingId(ctx) !== undefined && actingId(ctx) !== ctx.principal.id))
    raise(trace, "permission.no_grant", "Only a person changes who may call an agent.");
  const res = store.resources.get(input.agentId);
  if (!res || res.type !== "agent") raise(trace, "validation.not_found", "no such agent");
  must(ctx, store, res, "manage", "changing who may call this agent");
  const wasFresh = isFresh(ctx, store, ss);
  const row: Record<string, unknown> = { ...(res.row ?? {}) };
  if (input.on) delete row["agentsCanCall"];
  else row["agentsCanCall"] = false;
  if (Object.keys(row).length > 0) res.row = row;
  else delete res.row;
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [res.id], false);
  return { on: input.on };
}

/** What differs from its type among the rows of one type, and whether the caller was given the type or a row by name (not just the role they hold). */
export async function recordMarks(ctx: ShareCtx, input: { type: string }) {
  const store = storeOf(ctx);
  const trace = ctx.trace.traceId;
  const typeRes = store.resources.get(input.type);
  if (!typeRes || typeRes.type !== "record_type") raise(trace, "validation.not_found", "no such record type");
  // A person who cannot view the type may still hold rows of it by name, and the Records place asks about every type it lists (its "Shared with me" depends on the answer). They are told only what they can already see:
  // their own rows, no rights, and nothing about the type itself. Refusing here made every member's page load fire a 403 (client walk, 11 Nov 2026).
  const mayList = atLeast(typeRes.type, callerLevel(ctx, store, typeRes), "view");
  const snap = store.snapshot();
  const me = snap.info(ctx.principal.id);
  const now = ctx.now();
  const named = (id: string, whole: boolean): boolean => {
    if (!me) return false;
    const chain = whole ? (snap.chain(id) ?? []) : [store.resources.get(id)!];
    for (const c of chain)
      for (const g of snap.grantsOn(c.id) ?? []) {
        if (g.key.startsWith("role:") || !me.keys.has(g.key) || g.exp <= now || now < g.nb || now > g.na) continue;
        if (c.type === "space") continue;
        return true;
      }
    return false;
  };
  const direct = new Map<string, number>();
  for (const g of store.grants.values())
    if (g.resource.type === "record" && g.source !== AUDIENCE_SOURCE)
      direct.set(g.resource.id, (direct.get(g.resource.id) ?? 0) + 1);
  const rows: { id: string; audience: Audience; direct: number; mine: boolean }[] = [];
  for (const r of store.resources.values()) {
    if (r.type !== "record") continue;
    const home =
      r.row?.["audience"] === "added" || r.row?.["audience"] === "me"
        ? r.parentId
        : snap.chain(r.id)?.find((c) => c.type === "record_type")?.id;
    if (home !== input.type) continue;
    // a row the caller cannot see is not named to them
    if (callerLevel(ctx, store, r) === null) continue;
    const audience = audienceOf(r),
      n = direct.get(r.id) ?? 0,
      mine = r.ownerId !== ctx.principal.id && named(r.id, false);
    if (audience === "space" && n === 0 && !mine) continue;
    rows.push({ id: r.id, audience, direct: n, mine });
  }
  if (!mayList)
    return {
      can: { manage: false, edit: false, share: false, export: false },
      typeShared: false,
      audience: "added" as const,
      rows: rows.sort((a, b) => (a.id < b.id ? -1 : 1)),
    };
  return {
    can: rightsOf(ctx, store, typeRes),
    typeShared: !!me && typeRes.ownerId !== ctx.principal.id && named(input.type, true),
    audience: audienceOf(typeRes),
    rows: rows.sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

// ---- folders -------------------------------------------------------------------------------------------------------

function cleanName(ctx: AccessCtx, name: string): string {
  const n = name.trim();
  if (!n) raise(ctx.trace.traceId, "validation.bad_input", "a folder needs a name");
  if (n.length > 120) raise(ctx.trace.traceId, "validation.bad_input", "a folder name is at most 120 characters");
  return n;
}

function siblingNamed(
  ss: ShareStore,
  f: { id: string; type: string; parentId: string | null; scope: string; owner: string },
  name: string,
): boolean {
  const low = name.toLowerCase();
  for (const o of ss.folders.values()) {
    if (o.id === f.id || o.type !== f.type || o.parentId !== f.parentId || o.scope !== f.scope) continue;
    if (f.scope === "personal" && o.owner !== f.owner) continue;
    if (o.name.toLowerCase() === low) return true;
  }
  return false;
}

function folderView(ss: ShareStore, f: FolderRec, count: number) {
  const out: {
    id: string;
    type: string;
    name: string;
    parentId?: string;
    scope: "personal" | "space";
    owner: string;
    count: number;
  } = {
    id: f.id,
    type: f.type,
    name: f.name,
    scope: f.scope,
    owner: f.owner,
    count,
  };
  if (f.parentId) out.parentId = f.parentId;
  void ss;
  return out;
}

export async function foldersCreate(
  ctx: ShareCtx,
  input: { type: string; name: string; parentId?: string; scope?: "personal" | "space"; idempotencyKey?: string },
) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  const key = input.idempotencyKey ? `folders.create:${ctx.principal.id}:${input.idempotencyKey}` : "";
  if (key) {
    const hit = ss.idem.get(key);
    if (hit) return hit as { folder: ReturnType<typeof folderView> };
  }
  const name = cleanName(ctx, input.name);
  let scope: "personal" | "space" = input.scope ?? "personal";
  let parent: { rec: FolderRec; res: ResourceRec } | null = null;
  if (input.parentId) {
    parent = folderOf(ctx, ss, store, input.parentId);
    if (parent.rec.type !== input.type)
      raise(trace, "validation.precondition_failed", "a folder holds one type of thing");
    must(ctx, store, parent.res, "edit", "adding a folder here");
    if (input.scope && input.scope !== parent.rec.scope)
      raise(trace, "validation.precondition_failed", "a folder takes the scope of the folder it sits in");
    scope = parent.rec.scope;
  }
  const mayShare = !!store.snapshot().info(ctx.principal.id)?.perms.has("access.manage");
  if (scope === "space" && !parent && !mayShare)
    raise(trace, "permission.role_lacks_permission", "a Space folder needs access.manage");
  const draft = { id: "", type: input.type, parentId: parent ? parent.rec.id : null, scope, owner: ctx.principal.id };
  if (siblingNamed(ss, draft, name)) raise(trace, "validation.duplicate", "a folder with that name is already there");
  const wasFresh = isFresh(ctx, store, ss);
  const id = nid("fld");
  const rec: FolderRec = {
    id,
    type: input.type,
    name,
    parentId: draft.parentId,
    scope,
    owner: ctx.principal.id,
    createdAt: ctx.now(),
  };
  ss.folders.set(id, rec);
  store.resources.set(id, {
    id,
    type: "folder",
    parentId: rec.parentId,
    label: parent?.res.label ?? "public",
    ownerId: ctx.principal.id,
    holds: 0,
    row: { name, itemType: input.type, scope },
  });
  if (scope === "space" && !parent) {
    const grant: GrantRec = {
      id: nid("gnt"),
      subject: { kind: "group", id: EVERYONE },
      resource: { type: "folder", id },
      level: "view",
      conditions: {},
      by: ctx.principal.id,
      createdAt: ctx.now(),
      source: `${SPACE_FOLDER_SOURCE}${id}`,
    };
    store.grants.set(grant.id, grant);
    ctx.emit("grant.created", grant.id, {
      grantId: grant.id,
      subject: grant.subject,
      resource: grant.resource,
      level: grant.level,
      source: grant.source,
    });
  }
  ctx.emit("folder.created", id, { folderId: id, ...(rec.parentId ? { parentId: rec.parentId } : {}), name });
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [id], true);
  const out = { folder: folderView(ss, rec, 0) };
  if (key) ss.idem.set(key, out);
  return out;
}

export async function foldersRename(ctx: ShareCtx, input: { folderId: string; name: string }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const { rec, res } = folderOf(ctx, ss, store, input.folderId);
  must(ctx, store, res, "manage", "renaming a folder");
  const name = cleanName(ctx, input.name);
  if (name === rec.name) return { folder: folderView(ss, rec, countIn(ctx, store, ss, rec.id)) };
  if (siblingNamed(ss, rec, name))
    raise(ctx.trace.traceId, "validation.duplicate", "a folder with that name is already there");
  const from = rec.name;
  rec.name = name;
  if (res.row) res.row = { ...res.row, name };
  ctx.emit("folder.renamed", rec.id, { folderId: rec.id, from, to: name });
  persistFolders(ctx, ss);
  try {
    store.persist(ctx.db);
  } catch (e) {
    store.bump();
    throw e;
  }
  return { folder: folderView(ss, rec, countIn(ctx, store, ss, rec.id)) };
}

function isAncestor(ss: ShareStore, ancestor: string, of: string): boolean {
  let cur: string | null = of;
  const seen = new Set<string>();
  while (cur !== null && !seen.has(cur)) {
    if (cur === ancestor) return true;
    seen.add(cur);
    cur = ss.folders.get(cur)?.parentId ?? null;
  }
  return false;
}

export async function foldersMove(ctx: ShareCtx, input: { folderId: string; parentId: string | null }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  const { rec, res } = folderOf(ctx, ss, store, input.folderId);
  must(ctx, store, res, "manage", "moving a folder");
  const to = input.parentId;
  const from = rec.parentId;
  if (to === from) return { folder: folderView(ss, rec, countIn(ctx, store, ss, rec.id)) };
  let parent: { rec: FolderRec; res: ResourceRec } | null = null;
  if (to !== null) {
    parent = folderOf(ctx, ss, store, to);
    if (isAncestor(ss, rec.id, to))
      raise(trace, "validation.precondition_failed", "a folder cannot move inside itself");
    if (parent.rec.type !== rec.type)
      raise(trace, "validation.precondition_failed", "a folder holds one type of thing");
    if (parent.rec.scope !== rec.scope)
      raise(trace, "validation.precondition_failed", "a Space folder and a personal folder do not nest");
    must(ctx, store, parent.res, "edit", "moving a folder here");
    const stays = ctx.staysPut?.(rec.id, to);
    if (stays) raise(trace, "validation.precondition_failed", stays);
  }
  const moved = { id: rec.id, type: rec.type, parentId: to, scope: rec.scope, owner: rec.owner };
  if (siblingNamed(ss, moved, rec.name))
    raise(trace, "validation.duplicate", "a folder with that name is already there");
  const wasFresh = isFresh(ctx, store, ss);
  rec.parentId = to;
  res.parentId = to;
  if (to !== null)
    ctx.emit("folder.moved", rec.id, { folderId: rec.id, ...(from ? { fromParentId: from } : {}), toParentId: to });
  ctx.emit("item.moved", rec.id, {
    resource: { type: "folder", id: rec.id },
    ...(from ? { fromFolderId: from } : {}),
    ...(to ? { toFolderId: to } : {}),
  });
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [rec.id], true);
  return { folder: folderView(ss, rec, countIn(ctx, store, ss, rec.id)) };
}

/** Put an item back under the parent it had, or under nothing; an item with no owner goes to the person taking it out so it is never orphaned. */
function release(
  ctx: ShareCtx,
  store: AccessStore,
  ss: ShareStore,
  key: string,
  res: ResourceRec,
  orphanGuard: boolean,
): void {
  const back = ss.prev.get(key) ?? null;
  // moved into another folder while it was on the shelf (files.move): it lies there now, and the folder before is no longer its place
  if (res.parentId === ss.placement.get(key)) res.parentId = back !== null && store.resources.has(back) ? back : null;
  if (orphanGuard && res.ownerId === null) res.ownerId = ctx.principal.id;
  ss.placement.delete(key);
  ss.prev.delete(key);
}

/** Something was closed: what belongs to a closed project or deal comes off the shared shelves in the same call, or the shelf would keep it open. Answers what came off. */
function offShelves(ctx: ShareCtx, store: AccessStore, ss: ShareStore): string[] {
  const off: string[] = [];
  for (const key of closedOnShelves(store, ss.placement, ss.prev)) {
    const res = store.resources.get(key.slice(key.indexOf(":") + 1));
    const from = ss.placement.get(key);
    if (!res || from === undefined) continue;
    release(ctx, store, ss, key, res, false);
    ctx.emit("item.moved", res.id, { resource: { type: res.type, id: res.id }, fromFolderId: from });
    off.push(res.id);
  }
  return off;
}

/** The same for what was closed before closing did this. */
export async function clearShelves(ctx: ShareCtx): Promise<void> {
  await settleForWriter(ctx as AccessCtx);
  await primeStore(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const wasFresh = isFresh(ctx, store, ss);
  const off = offShelves(ctx, store, ss);
  if (off.length === 0) return;
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, off, true);
}

export async function foldersDelete(ctx: ShareCtx, input: { folderId: string }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const { rec, res } = folderOf(ctx, ss, store, input.folderId);
  must(ctx, store, res, "manage", "deleting a folder");
  const wasFresh = isFresh(ctx, store, ss);
  const doomed = [...ss.folders.values()].filter((f) => isAncestor(ss, rec.id, f.id)).map((f) => f.id);
  leaving(doomed);
  const gone = new Set(doomed);
  const roots: string[] = [];
  const moves: { res: ResourceRec; from: string }[] = [];
  for (const [key, fid] of [...ss.placement]) {
    if (!gone.has(fid)) continue;
    const cut = key.indexOf(":");
    const item = store.resources.get(key.slice(cut + 1));
    if (!item) {
      ss.placement.delete(key);
      ss.prev.delete(key);
      continue;
    }
    release(ctx, store, ss, key, item, true);
    roots.push(item.id);
    moves.push({ res: item, from: fid });
  }
  for (const [id, g] of [...store.grants]) {
    if (g.resource.type === "folder" && gone.has(g.resource.id)) {
      store.grants.delete(id);
      ctx.emit("grant.revoked", id, {
        grantId: id,
        subject: g.subject,
        resource: g.resource,
        reason: "folder_deleted",
      });
    }
  }
  for (const id of doomed) {
    ss.folders.delete(id);
    store.resources.delete(id);
  }
  for (const m of moves)
    ctx.emit("item.moved", m.res.id, { resource: { type: m.res.type, id: m.res.id }, fromFolderId: m.from });
  for (const id of doomed) ctx.emit("folder.deleted", id, { folderId: id });
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, roots, true);
  return { deleted: true };
}

/** What an item takes with it into a folder: the grants on the folder and its ancestors that are live now. */
function inheritedGrants(store: AccessStore, folderId: string, now: number): GrantRec[] {
  const chain = store.snapshot().chain(folderId) ?? [];
  const ids = new Set(chain.map((c) => c.id));
  return [...store.grants.values()].filter(
    (g) => ids.has(g.resource.id) && (g.conditions.expiresAt === undefined || g.conditions.expiresAt > now),
  );
}

export async function foldersPlace(ctx: ShareCtx, input: { resource: ResourceRef; folderId: string }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const trace = ctx.trace.traceId;
  const res = resourceOf(ctx, store, input.resource);
  if (res.type === "folder") raise(trace, "validation.precondition_failed", "move a folder with folders.move");
  const { rec: folder, res: folderRes } = folderOf(ctx, ss, store, input.folderId);
  if (folder.type !== res.type)
    raise(trace, "validation.precondition_failed", `this folder holds ${folder.type} items`);
  const key = pk(res.type, res.id);
  const current = ss.placement.get(key) ?? null;
  hideFrom(ctx, store, res);
  if (current === folder.id) return { ok: true };
  const have = must(ctx, store, res, current ? "manage" : "edit", "moving it");
  must(ctx, store, folderRes, "edit", "adding to this folder");
  const stays = ctx.staysPut?.(res.id, folder.id);
  if (stays) raise(trace, "validation.precondition_failed", stays);
  // putting it in a folder hands the folder's access to the item; you cannot hand over more than you hold on the item
  const wasFresh = isFresh(ctx, store, ss);
  for (const g of inheritedGrants(store, folder.id, ctx.now())) {
    if (rank(res.type, g.level) > rank(res.type, have))
      raise(trace, "permission.not_contained", `the folder gives ${g.level} and you hold ${have} on this`);
  }
  if (current) release(ctx, store, ss, key, res, false);
  if (!ss.prev.has(key)) ss.prev.set(key, res.parentId);
  ss.placement.set(key, folder.id);
  res.parentId = folder.id;
  ctx.emit("item.moved", res.id, {
    resource: { type: res.type, id: res.id },
    ...(current ? { fromFolderId: current } : {}),
    toFolderId: folder.id,
  });
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [res.id], true);
  return { ok: true };
}

export async function foldersUnplace(ctx: ShareCtx, input: { resource: ResourceRef }) {
  await settleForWriter(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const res = resourceOf(ctx, store, input.resource);
  const key = pk(res.type, res.id);
  const current = ss.placement.get(key);
  hideFrom(ctx, store, res);
  if (!current) return { ok: true };
  // taking it out removes what the folder gave others, so it needs Manage
  must(ctx, store, res, "manage", "taking it out of the folder");
  const wasFresh = isFresh(ctx, store, ss);
  release(ctx, store, ss, key, res, true);
  ctx.emit("item.moved", res.id, { resource: { type: res.type, id: res.id }, fromFolderId: current });
  changed(ctx, store, "assignment");
  commit(ctx, store, ss, wasFresh, [res.id], true);
  return { ok: true };
}

// ---- lists --------------------------------------------------------------------------------------------------------------

function titleOf(ss: ShareStore, res: ResourceRec): string {
  const f = ss.folders.get(res.id);
  if (f) return f.name;
  const t = res.row?.["title"] ?? res.row?.["name"];
  return typeof t === "string" && t ? t : res.id;
}

/** Items of one type this person can see, with their section. Section comes from `via` alone, so a replica can compute it from my_access. */
function mine(ctx: AccessCtx, store: AccessStore, ss: ShareStore, person: string, type: string): AccessRow[] {
  ensureFresh(ctx, store, ss);
  const out: AccessRow[] = [];
  for (const row of ss.access.values()) if (row.person === person && row.type === type) out.push(row);
  return out;
}

export const sectionOfVia = (via: Via): Section =>
  via === "owner" ? "personal" : via === "space" ? "space" : "shared";

function countIn(ctx: AccessCtx, store: AccessStore, ss: ShareStore, folderId: string, person?: string): number {
  const who = person ?? ctx.principal.id;
  ensureFresh(ctx, store, ss);
  let n = 0;
  for (const [key, fid] of ss.placement) {
    if (!isAncestor(ss, folderId, fid)) continue;
    const cut = key.indexOf(":");
    if (ss.access.has(ak(who, key.slice(0, cut), key.slice(cut + 1)))) n++;
  }
  return n;
}

export async function foldersList(ctx: ShareCtx, input: { type: string; scope?: "personal" | "space" }) {
  await settleView(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  ensureFresh(ctx, store, ss);
  const folders = [...ss.folders.values()]
    .filter(
      (f) =>
        f.type === input.type &&
        (!input.scope || f.scope === input.scope) &&
        ss.access.has(ak(ctx.principal.id, "folder", f.id)) &&
        !isTrashed(store.resources.get(f.id)),
    )
    .sort((a, b) =>
      a.name.toLowerCase() < b.name.toLowerCase()
        ? -1
        : a.name.toLowerCase() > b.name.toLowerCase()
          ? 1
          : a.id < b.id
            ? -1
            : 1,
    );
  return { folders: folders.map((f) => folderView(ss, f, countIn(ctx, store, ss, f.id))) };
}

export async function lists(
  ctx: ShareCtx,
  input: { type: string; section?: Section; folder?: string; cursor?: string; limit?: number },
) {
  await settleView(ctx as AccessCtx);
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  const person = ctx.principal.id;
  // a file or folder that Files put in Trash is not listed: the mark is on the resource row (see TRASH_KEY), read here with the rows, no call to Files
  const all = mine(ctx, store, ss, person, input.type);
  const rows =
    input.type === "file" || input.type === "folder" ? all.filter((r) => !isTrashed(store.resources.get(r.id))) : all;
  const marks = ctx.marks?.(person, input.type);
  const starred = marks?.starred ?? new Set<string>();
  const following = marks?.following ?? new Set<string>();
  const counts: Record<string, number> = { personal: 0, shared: 0, space: 0, starred: 0, following: 0 };
  const picked: AccessRow[] = [];
  for (const r of rows) {
    const sec = sectionOfVia(r.via);
    counts[sec] = (counts[sec] ?? 0) + 1;
    if (starred.has(r.id)) counts["starred"] = (counts["starred"] ?? 0) + 1;
    if (following.has(r.id)) counts["following"] = (counts["following"] ?? 0) + 1;
    const folderId = ss.placement.get(pk(r.type, r.id));
    if (folderId) counts[folderId] = (counts[folderId] ?? 0) + 1;
    if (
      input.section === "starred"
        ? !starred.has(r.id)
        : input.section === "following"
          ? !following.has(r.id)
          : input.section && sec !== input.section
    )
      continue;
    if (input.folder && folderId !== input.folder) continue;
    picked.push(r);
  }
  const view = picked
    .map((r) => {
      const res = store.resources.get(r.id);
      const folderId = ss.placement.get(pk(r.type, r.id));
      const row: {
        type: string;
        id: string;
        title: string;
        via: Via;
        level: Level;
        folderId?: string;
        starred: boolean;
        following: boolean;
      } = {
        type: r.type,
        id: r.id,
        title: res ? titleOf(ss, res) : r.id,
        via: r.via,
        level: r.level,
        starred: starred.has(r.id),
        following: following.has(r.id),
      };
      if (folderId) row.folderId = folderId;
      // the lower-case title once per row, not twice per comparison (a list of 50,000 rows held the loop for about 100 ms in its sort)
      return { row, key: row.title.toLowerCase() };
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.row.id < b.row.id ? -1 : 1))
    .map((x) => x.row);
  const p = page(view, input.cursor, input.limit);
  return { rows: p.rows, counts, total: p.total, ...(p.next ? { next: p.next } : {}) };
}

/** Rebuild the cache and return a person's rows; used by tests and by the sync filter. */
export function myAccess(ctx: AccessCtx, person: string): AccessRow[] {
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  ensureFresh(ctx, store, ss);
  return [...ss.access.values()].filter((r) => r.person === person);
}

/** For the tests: the rows my_access holds now for everyone, worked out by the path a reader takes (kept, incremental when it can be), sorted. */
export function accessRowsNow(ctx: AccessCtx): AccessRow[] {
  const store = storeOf(ctx);
  const ss = shareOf(ctx);
  ensureFresh(ctx, store, ss);
  return [...ss.access.values()].sort((a, b) => (ak(a.person, a.type, a.id) < ak(b.person, b.type, b.id) ? -1 : 1));
}
/** For the tests: the same rows worked out from nothing, by a full pass over a store loaded from the tables and a share state loaded from the tables, writing nothing. */
export function accessRowsFull(ctx: AccessCtx): AccessRow[] {
  const store = storeOf(ctx);
  const ss = loadShare(ctx);
  let snap = store.snapshot();
  if (hasRoleGrants(snap)) snap = store.buildSnapshot();
  const people = [...store.principals.values()]
    .filter((p) => p.kind === "person" && p.status === "active")
    .map((p) => p.id);
  return [...computeRows(ss, store, snap, people, null, ctx.now()).values()].sort((a, b) =>
    ak(a.person, a.type, a.id) < ak(b.person, b.type, b.id) ? -1 : 1,
  );
}

/**
 * The host's own safety step (a consumer of projects' project.folder_unfollowed): a Files folder that could not follow its record is closed to the people added. Only the host's own services call it; it
 * only narrows (audience "added"), so it needs no Manage; every other folder rule stays as it was.
 */
export async function folderNarrow(ctx: ShareCtx, input: { folderId: string }) {
  if (!isHostOwnService(ctx.principal))
    raise(ctx.trace.traceId, "permission.no_grant", "Only the server narrows a folder this way.");
  const r = await audienceSet(
    ctx,
    { resource: { type: "folder", id: input.folderId } as ResourceRef, audience: "added" },
    { hostNarrow: true },
  );
  return { audience: r.audience };
}

/** For tests: does the kept copy of the resources hold exactly the resources of the store it was published for (null when nothing is kept)? */
export function keptBaseCheck(ctx: AccessCtx): { same: boolean; size: number } | null {
  const raw = rawDbOf(ctx.db);
  const kept = raw ? KEPT.get(raw) : undefined;
  if (!kept) return null;
  const a = kept.base.resources;
  const b = kept.store.resources;
  let same = a.size === b.size;
  if (same) for (const [id, r] of b) if (a.get(id) !== r) same = false;
  return { same, size: a.size };
}

/**
 * A chat narrowed to some people lets those people in with a grant each (modules/chat/handlers/reach-door.ts). This is the one way chat writes them: system only (a call another capability made, or the server's own
 * service doing a backfill, where access.share would refuse for want of a delegator). It gives `use` on one thread to named people and takes it back from named people, tagged `reach:<thread>`, and does
 * nothing else: no other level, no other source, no other resource type, no one who is not an active person. A direct call by a person or an agent is refused.
 */
export async function reachGrant(ctx: ShareCtx, input: { threadId: string; give?: string[]; revoke?: string[] }) {
  const trace = ctx.trace.traceId;
  // the host's own service (the backfill), or a call the chat module itself made: any other capability a person or an agent nests through is refused, whatever its depth
  const c = ctx as ShareCtx & { depth?: number; forwarded?: boolean; callerCap?: string; callerModule?: string };
  const fromChat =
    isSystemCall(c) &&
    c.forwarded !== true &&
    // the module that owns the calling capability, set by the pipeline from the registry the host loaded: the name alone is not enough, an app a Space installs could declare a capability called chat.x
    c.callerModule === "chat" &&
    /^(threads|chat)\./.test(c.callerCap ?? "") &&
    !isHostService(ctx.principal);
  if (!isHostService(ctx.principal) && !fromChat)
    raise(trace, "permission.no_grant", "Only the server lets people into a narrowed chat.");
  await settleForWriter(ctx as AccessCtx);
  const actx = ctx as AccessCtx;
  const store = storeOf(actx);
  const ss = shareOf(actx);
  const res = store.resources.get(input.threadId);
  if (!res || res.type !== "thread") raise(trace, "validation.not_found", "no such thread");
  const source = `reach:${res.id}`;
  const wasFresh = isFresh(actx, store, ss);
  let given = 0;
  let taken = 0;
  for (const person of input.revoke ?? []) {
    for (const g of [...store.grants.values()]) {
      if (g.source !== source || g.subject.kind !== "person" || g.subject.id !== person || g.resource.id !== res.id) continue;
      store.grants.delete(g.id);
      taken++;
      ctx.emit("grant.revoked", g.id, { grantId: g.id, subject: g.subject, resource: g.resource, reason: "unshared" });
    }
  }
  for (const person of input.give ?? []) {
    const p = store.principals.get(person);
    if (!p || p.kind !== "person" || p.status !== "active") raise(trace, "validation.not_found", "no such person");
    const had = [...store.grants.values()].some(
      (g) => g.source === source && g.subject.kind === "person" && g.subject.id === person && g.resource.id === res.id,
    );
    if (had) continue;
    const grant: GrantRec = {
      id: nid("gnt"),
      subject: { kind: "person", id: person },
      resource: { type: res.type, id: res.id },
      level: "use",
      conditions: {},
      by: ctx.principal.id,
      createdAt: ctx.now(),
      source,
    };
    store.grants.set(grant.id, grant);
    given++;
    ctx.emit("grant.created", grant.id, { grantId: grant.id, subject: grant.subject, resource: grant.resource, level: "use", source });
  }
  if (given + taken > 0) {
    changedGrants(actx, store);
    commit(actx, store, ss, wasFresh, [res.id], false);
  }
  return { given, taken };
}
