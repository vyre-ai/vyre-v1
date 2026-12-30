import { tryAll, tryRun } from "../../lib/erase-agent.ts";
import { leaving } from "../../host/src/seams/answer-kept.ts";
// Access host calls (ruling 70): the access module's tables are the one source authorize reads. The host folds the log's access events into them, then asks for the snapshot.
//   access.sync          events in log order; each moves the store (a person who joined, a suspension, a resource, a seeded role or grant), the module persists the result and answers the snapshot.
//   access.snapshot      the authorize snapshot built from the store.
// The log is also how a Space seeded outside this module (roles, principals, resources, grants as `role.defined`, `principal.created`, ...) reaches the store. A cursor kept in the
// store makes the replay safe at every boot: an event at or below it is already applied, so a revoke made since is never undone by a restart.
import { cardsFor } from "./handlers/request-cards.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import type { AccessSnapshot } from "../../kernel/src/authorize/index.ts";
import { isElevatedRole } from "../../kernel/src/authorize/snapshot.ts";
import { ON_TASK } from "../../lib/trust.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { rawDbOf } from "../../host/src/ctx/db.ts";
import { keptByItsPerson, ownerRowAfterHandover } from "./handlers/share.ts";
import { freshStartAccess } from "./handlers/fresh-start.ts";
import { strays, tieBack } from "./handlers/strays.ts";
import { projectTakenOut, takenOut } from "./taken-out.ts";
import {
  AccessStore,
  CURSOR_KEY,
  agentLevel,
  asKeptWriter,
  EVERYONE,
  LABEL_RANK,
  changed,
  clearMadeBy,
  freezeSliced,
  kernelResource,
  labelOf,
  loadStore,
  loadStoreSliced,
  rowOfResource,
  sealSnapshot,
  sealStore,
  setPrivate,
  TRASH_KEY,
  setDecisionView,
  setGrantAdopter,
  setResourceAdopter,
  setWriterView,
  setSyncTail,
  mapVersion,
  mapChangesSince,
  setLoadStamp,
  kernelGrant,
  setReadView,
  storeOf,
  withRoleGrants,
} from "./projections.ts";
import type {
  AccessCtx,
  Cond,
  Db,
  GrantRec,
  Label,
  Level,
  PKind,
  Ref,
  ResourceRec,
  Status,
  SubjectKind,
} from "./projections.ts";

export interface LogEvent {
  seq: number;
  type: string;
  payload: unknown;
}

/** fieldLabels key without a dot: the snapshot skips it, so it carries the cursor without becoming a field label */
const CURSOR = CURSOR_KEY;

/** the event names access.sync folds; the host sends only these */
export const ACCESS_EVENTS = [
  "role.defined",
  "principal.created",
  "principal.role_set",
  "group.member_added",
  "resource.created",
  "grant.created",
  "grant.revoked",
  "principal.suspended",
  "principal.reactivated",
  "member.removed",
  "space.ownership_transferred",
  "agent.privacy_set",
  "agent.renamed",
  // Files' Trash events: the module keeps a Trash mark on its own file and folder rows (trashEvent), so access.lists leaves a trashed one out without asking Files
  "file.deleted",
  "file.restored",
  "file.purged",
  "folder.deleted",
  "folder.restored",
  "folder.purged",
] as const;

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

function pkind(k: unknown): PKind {
  if (k === "agent" || k === "actor" || k === "service") return k;
  if (k === "svc") return "service";
  return "person";
}

// The fold replaces a record rather than changing it: the kept store's records are frozen (projections.ts sealStore), and a reader still holding one keeps what it read.
function setStatus(store: AccessStore, id: string | undefined, status: Status): boolean {
  const p = id ? store.principals.get(id) : undefined;
  if (!p || p.status === status) return false;
  store.principals.set(p.id, { ...p, status });
  return true;
}

/** Seeded grant rows name an `actor`, `group` or `role`; the module keeps the same words. */
function seededGrant(store: AccessStore, p: Record<string, unknown>, at: number): GrantRec | null {
  const id = str(p["id"]),
    subjectId = str(p["subject_id"]),
    type = str(p["resource_type"]);
  const sk = p["subject_kind"];
  if (!id || !subjectId || !type || (sk !== "actor" && sk !== "group" && sk !== "role")) return null;
  const c = rec(p["conditions"]);
  const conditions: Cond = {};
  if (c["rowFilter"] !== undefined) conditions.rowFilter = c["rowFilter"];
  if (Array.isArray(c["hiddenFields"]))
    conditions.hiddenFields = c["hiddenFields"].filter((x): x is string => typeof x === "string");
  if (typeof c["notBefore"] === "number" && typeof c["notAfter"] === "number")
    conditions.window = { from: c["notBefore"], to: c["notAfter"] };
  if (typeof p["expires_at"] === "number") conditions.expiresAt = p["expires_at"];
  const level = agentLevel(type, p["level"] as Level);
  // Gateway events use the historical `actor` wire kind for all non-person
  // principals. Resolve that alias against the principal projection so agent
  // home grants authorize the agent itself, while outside actors remain actors.
  const kind = sk === "actor" ? (store.principals.get(subjectId)?.kind ?? "actor") : (sk as SubjectKind);
  return {
    id,
    subject: { kind, id: subjectId },
    resource: { type, id: str(p["resource_id"]) ?? "*" },
    level,
    conditions,
    by: str(p["by"]) ?? "svc_host",
    createdAt: at,
    // a grant a call made for the thing it made (made-by:<agent>) says so, so the share list can show who made it
    ...(typeof p["source"] === "string" &&
    (p["source"].startsWith("made-by:") || p["source"].startsWith("birth:") || p["source"] === ON_TASK)
      ? { source: p["source"] }
      : {}),
  };
}

/** One thing changes hands. Answers whether anything moved; the caller saves. */
function handOver(actx: AccessCtx, store: AccessStore, r: ResourceRec, from: string, to: string): boolean {
  const heldBy = (who: string) =>
    [...store.grants.entries()].filter(
      ([, g]) =>
        g.resource.type === r.type &&
        g.resource.id === r.id &&
        (g.subject.kind === "person" || (g.subject.kind === "actor" && who.startsWith("usr_"))) &&
        g.subject.id === who,
    );
  const held = heldBy(from);
  if (r.ownerId === from) {
    // an agent handed over: the access engine's own record of who owns it moves in the same change, first, so nothing reads the previous owner as the agent's person (whose authority a turn
    // nobody asked for used to borrow, and whose owner's rights on the agent stayed) while the new owner lacks them (lead 12 Nov)
    if (r.type === "agent") {
      const p = store.principals.get(r.id);
      if (p && p.kind === "agent" && p.owner === from) p.owner = to;
    }
    // theirs: the resource changes owner and their direct grants on it go. Given to a person, it is theirs and no longer the Space's (the host's mark goes, so a Space transfer leaves it)
    r.ownerId = to;
    if (r.row?.["spaceOwned"] === true) {
      const { spaceOwned: _m, ...rest } = r.row;
      void _m;
      if (Object.keys(rest).length) r.row = rest;
      else delete r.row;
    }
    for (const [id] of held) store.grants.delete(id);
    dropMadeBy(store, r.id, true);
    ownerRowAfterHandover(actx, store, r);
  } else if (held.length > 0) {
    // not theirs, only a grant of theirs: the grant moves to the heir and the owner stays whoever it was (nobody gains ownership of what they did not own)
    const mine = heldBy(to);
    for (const [id, g] of held) {
      const dup = mine.some(([, m]) => m.source === g.source && m.level === g.level);
      if (dup) store.grants.delete(id);
      else g.subject = { kind: "person", id: to };
    }
  } else return false; // the previous owner has nothing here: nothing moves
  return true;
}

/** The made-by grants on a thing (source made-by:<agent>) go when the owner changed, or when the place it now sits in is labelled above the clearance of the agent that holds one. A move between places the owner controls leaves them. */
export function dropMadeBy(store: AccessStore, resourceId: string, ownerChanged: boolean): void {
  const grants = [...store.grants.entries()].filter(
    ([, g]) => g.resource.id === resourceId && g.source?.startsWith("made-by:") === true,
  );
  if (grants.length === 0) return;
  let label = 0;
  for (let at: string | null = resourceId, hops = 0; at !== null && hops < 64; hops++) {
    const r = store.resources.get(at);
    if (!r) break;
    label = Math.max(label, LABEL_RANK[r.label]);
    at = r.parentId;
  }
  for (const [gid, g] of grants) {
    const clearance = Math.max(
      0,
      ...store.rolesOf(g.subject.id).map((rid) => LABEL_RANK[store.roles.get(rid)?.clearance ?? "public"]),
    );
    if (ownerChanged || label > clearance) store.grants.delete(gid);
  }
}

/** The mark as the resource holds it now. A record is replaced, never edited (see applyEvent). */
function setTrash(store: AccessStore, id: string, root: string | null, idx?: TrashIndex): boolean {
  const r = store.resources.get(id);
  if (!r || (r.type !== "file" && r.type !== "folder")) return false;
  const had = r.row?.[TRASH_KEY];
  if (idx?.byRoot) {
    if (typeof had === "string") idx.byRoot.get(had)?.delete(id);
    if (root !== null) {
      const at = idx.byRoot.get(root);
      if (at) at.add(id);
      else idx.byRoot.set(root, new Set([id]));
    }
  }
  if (root === null) {
    if (had === undefined) return false;
    const { [TRASH_KEY]: _t, ...rest } = r.row ?? {};
    void _t;
    const { row: _r, ...bare } = r;
    void _r;
    store.resources.set(id, Object.keys(rest).length ? { ...bare, row: rest } : bare);
    return true;
  }
  if (had === root) return false;
  store.resources.set(id, { ...r, row: { ...(r.row ?? {}), [TRASH_KEY]: root } });
  return true;
}

/**
 * What a batch of Trash events looks things up in, built once from the store the first time one of them needs it and kept up to date by the marks the batch itself sets: the children of each file or folder
 * (by parent id), and the ids that carry each root's mark. A step in the store that is not a Trash event drops it (the caller sets `idx.kids = null`). Without it every event walked every resource in the store.
 */
export interface TrashIndex {
  kids: Map<string, string[]> | null;
  byRoot: Map<string, Set<string>> | null;
  /** how many more marks this call may set (a folder of ten thousand files is set in steps, see TRASH_STEP) */
  left: number;
  /** the marks still to set or clear, in the order of their events: the store's own queue */
  backlog: TrashTask[];
}
/** What is left of a folder's Trash or restore: the ids still to mark with `root` (set), or to take the mark `root` off (clear). */
interface TrashTask {
  root: string;
  set: boolean;
  ids: string[];
  at: number;
}
/** How many marks one call of access.sync sets or clears at most: about 15 ms of the server's loop (a folder of 10,000 files cost 70 to 110 ms in one call). The rest is done by the calls that follow (hostCalls access.trash_pending). */
export const TRASH_STEP = 2000;
const BACKLOGS = new WeakMap<AccessStore, TrashTask[]>();
/** How many marks the store still has to set or clear (the host calls access.sync again, with no events, until this is 0). */
export const pendingTrash = (store: AccessStore): number =>
  (BACKLOGS.get(store) ?? []).reduce((n, t) => n + t.ids.length - t.at, 0);
export function newTrashIndex(store?: AccessStore, step: number = TRASH_STEP): TrashIndex {
  let backlog: TrashTask[] = [];
  if (store) {
    backlog = BACKLOGS.get(store) ?? [];
    BACKLOGS.set(store, backlog);
  }
  return { kids: null, byRoot: null, left: step, backlog };
}

/** Do the marks that are still queued: all of them (`all`, before an event that could meet them) or as many as this call has left. */
export function drainTrash(store: AccessStore, idx: TrashIndex, all: boolean): string[] {
  const touched: string[] = [];
  while (idx.backlog.length) {
    const t = idx.backlog[0]!;
    while (t.at < t.ids.length && (all || idx.left > 0)) {
      const id = t.ids[t.at++]!;
      const had = store.resources.get(id)?.row?.[TRASH_KEY];
      // a set takes only what is not marked; a clear takes off only the mark of its own root
      if (t.set ? had === undefined : had === t.root) {
        if (setTrash(store, id, t.set ? t.root : null, idx)) touched.push(id);
        idx.left--;
      }
    }
    if (t.at < t.ids.length) break;
    idx.backlog.shift();
  }
  return touched;
}

/** The files and folders under a folder (its descendants in the resource tree, the folder itself not included), by the children index. */
function underFolder(store: AccessStore, folderId: string, idx: TrashIndex): string[] {
  if (!idx.kids) {
    const kids = new Map<string, string[]>();
    for (const r of store.resources.values()) {
      if (r.parentId === null || (r.type !== "file" && r.type !== "folder")) continue;
      const at = kids.get(r.parentId);
      if (at) at.push(r.id);
      else kids.set(r.parentId, [r.id]);
    }
    idx.kids = kids;
  }
  const out: string[] = [];
  const seen = new Set<string>([folderId]);
  for (let at = [folderId]; at.length; ) {
    const next: string[] = [];
    for (const id of at)
      for (const kid of idx.kids.get(id) ?? [])
        if (!seen.has(kid)) {
          seen.add(kid);
          out.push(kid);
          next.push(kid);
        }
    at = next;
  }
  return out;
}

/** The ids that carry this root's mark. */
function markedBy(store: AccessStore, root: string, idx: TrashIndex): string[] {
  if (!idx.byRoot) {
    const by = new Map<string, Set<string>>();
    for (const r of store.resources.values()) {
      const m = r.row?.[TRASH_KEY];
      if (typeof m !== "string") continue;
      const at = by.get(m);
      if (at) at.add(r.id);
      else by.set(m, new Set([r.id]));
    }
    idx.byRoot = by;
  }
  return [...(idx.byRoot.get(root) ?? [])];
}

/**
 * Files' Trash events, folded into the Trash mark of the file and folder resources (projections.ts TRASH_KEY). The mark holds what Files' own Trash row holds as root_id, so a folder put in Trash takes
 * with it only what was not in Trash already, and bringing the folder back brings back only what it took (a file that was trashed by itself stays in Trash). A file taken out of Trash on its own
 * loses its mark whatever its root was. A purge marks too: whatever is left of a purged file or folder in the store is never listed. Answers the ids whose rows changed, or null for an event that is not one of these.
 */
export function trashEvent(
  store: AccessStore,
  e: LogEvent,
  idx: TrashIndex = newTrashIndex(undefined, Number.POSITIVE_INFINITY),
): string[] | null {
  const p = rec(e.payload);
  const touched: string[] = [];
  if (!/^(file|folder)\.(deleted|restored|purged)$/.test(e.type)) return null;
  // an event that is met while marks are still queued finds them done: the order of the events is the order of the marks
  touched.push(...drainTrash(store, idx, true));
  const mark = (id: string, root: string | null): void => {
    if (setTrash(store, id, root, idx)) touched.push(id);
  };
  switch (e.type) {
    case "file.deleted":
    case "file.purged": {
      const id = str(p["fileId"]);
      if (id) mark(id, id);
      return touched;
    }
    case "file.restored": {
      const id = str(p["fileId"]);
      if (id) mark(id, null);
      return touched;
    }
    case "folder.deleted":
    case "folder.purged": {
      const id = str(p["folderId"]);
      if (!id) return touched;
      mark(id, id);
      // under it: only what is not marked yet (a file or folder that was in Trash before keeps its own root); what this call has no room for is queued
      const rest: string[] = [];
      for (const child of underFolder(store, id, idx)) {
        if (store.resources.get(child)?.row?.[TRASH_KEY] !== undefined) continue;
        if (idx.left > 0) {
          idx.left--;
          mark(child, id);
        } else rest.push(child);
      }
      if (rest.length) idx.backlog.push({ root: id, set: true, ids: rest, at: 0 });
      return touched;
    }
    case "folder.restored": {
      const id = str(p["folderId"]);
      if (!id) return touched;
      const rest: string[] = [];
      for (const marked of markedBy(store, id, idx)) {
        if (idx.left > 0) {
          idx.left--;
          mark(marked, null);
        } else rest.push(marked);
      }
      if (rest.length) idx.backlog.push({ root: id, set: false, ids: rest, at: 0 });
      return touched;
    }
    default:
      return null;
  }
}

/**
 * Move the store by one event. True when something changed. Rule: a record (role, group, principal, grant, resource) is replaced, never edited in place. The store access.sync keeps lives as
 * long as the snapshot built from it, which holds some of its objects by reference, and its records are frozen (projections.ts sealStore), so an edit in place would throw.
 */
export function applyEvent(store: AccessStore, e: LogEvent, at: number, grantAt: number = at): boolean {
  const p = rec(e.payload);
  switch (e.type) {
    case "role.defined": {
      const id = str(p["id"]);
      if (!id) return false;
      const perms = Array.isArray(p["perms"]) ? p["perms"].filter((x): x is string => typeof x === "string") : [];
      store.roles.set(id, {
        id,
        name: str(p["name"]) ?? id,
        builtIn: false,
        clearance: labelOf(Number(p["clearance"]) || 0),
        assignableToAgents: true,
        permissions: perms,
      });
      return true;
    }
    case "principal.created": {
      const id = str(p["id"]) ?? str(p["principalId"]);
      if (!id) return false;
      const seeded = str(p["id"]) !== undefined;
      const have = store.principals.get(id);
      // identity and access announce an account the module already holds: keep what it has
      if (have && !seeded) {
        const name = str(p["name"])?.trim();
        const placeholder =
          have.name === id ||
          (have.name === "Owner" &&
            [...store.resources.values()].some((resource) => resource.type === "space" && resource.ownerId === id));
        if (name && placeholder && have.kind === pkind(p["kind"]) && name !== have.name) {
          store.principals.set(id, { ...have, name });
          return true;
        }
        return false;
      }
      const given = p["status"];
      const status: Status = given === "suspended" || given === "removed" ? given : "active";
      const next = {
        id,
        kind: pkind(p["kind"]),
        name: str(p["name"]) ?? have?.name ?? id,
        status,
        createdAt: have?.createdAt ?? at,
        ...(str(p["owner"]) ? { owner: str(p["owner"])! } : {}),
      };
      store.principals.set(id, next);
      return true;
    }
    case "agent.renamed": {
      // an agent's principal carries the agent's current name (the principal is made once, at agent.created)
      const id = str(p["agentId"]);
      const name = str(p["name"])?.trim();
      const have = id ? store.principals.get(id) : undefined;
      if (!id || !name || !have || have.kind !== "agent" || have.name === name) return false;
      store.principals.set(id, { ...have, name });
      return true;
    }
    case "agent.privacy_set": {
      // a person's own assistant or outside agent: to everyone else it is named as its person (owner ruling 3 Nov). Kept beside the cursor in access_fields (a key with no dot is no field label).
      const id = str(p["agentId"]);
      if (!id) return false;
      return setPrivate(store, id, p["private"] === true, p["assistant"] === true);
    }
    case "principal.role_set": {
      const holder = str(p["holder"]),
        given = str(p["role"]);
      if (!holder || !given) return false;
      // older events name the built-in role ("member"); every later call (unassign, removal) wants the role id
      const role = LEGACY_ROLE[given] ?? given;
      const have = store.assignments.get(holder) ?? [];
      if (have.includes(role)) return false;
      store.assignments.set(holder, [...have, role]);
      return true;
    }
    case "group.member_added": {
      const gid = str(p["group"]),
        mid = str(p["member"]);
      if (!gid || !mid) return false;
      const g = store.groups.get(gid) ?? {
        id: gid,
        name: gid === EVERYONE ? "Everyone" : gid,
        builtIn: gid === EVERYONE,
        members: [] as Ref[],
        managers: [] as Ref[],
      };
      if (g.members.some((m) => m.id === mid)) return false;
      store.groups.set(gid, {
        ...g,
        members: [...g.members, { kind: store.principals.get(mid)?.kind ?? "person", id: mid }],
      });
      return true;
    }
    case "space.ownership_transferred": {
      const from = str(p["from"]),
        to = str(p["to"]);
      if (
        !from ||
        !to ||
        from === to ||
        store.principals.get(to)?.status !== "active" ||
        store.principals.get(to)?.kind !== "person"
      )
        return false;
      const spaces = [...store.resources.values()].filter((row) => row.type === "space" && row.ownerId === from);
      if (spaces.length !== 1) return false;
      const row = spaces[0]!;
      store.resources.set(row.id, { ...row, ownerId: to });
      // what the host registered in the Space owner's name (marked spaceOwned) follows the Space's owner, so a former owner keeps no Manage on it by ownership; what a person made, or was
      // given by a per-resource transfer, carries no mark and stays theirs (review 2 C, review 3 N1 and N3)
      for (const t of [...store.resources.values()])
        if (t.row?.["spaceOwned"] === true && t.ownerId === from) store.resources.set(t.id, { ...t, ownerId: to });
      const isOwner = (id: string): boolean =>
        id === "owner" || id === "rol_owner" || store.roles.get(id)?.name.toLowerCase() === "owner";
      for (const [holder, roles] of store.assignments)
        store.setRoles(
          holder,
          roles.filter((id) => !isOwner(id)),
        );
      store.assignments.set(from, [...new Set([...store.rolesOf(from), "rol_admin"])]);
      store.assignments.set(to, [...new Set([...store.rolesOf(to), "rol_owner"])]);
      return true;
    }
    case "resource.created": {
      const id = str(p["id"]),
        type = str(p["type"]);
      if (!id || !type) return false;
      const have = store.resources.get(id);
      // the host's mark (host/src/daemon/access.ts spaceOwned) is as the latest registration says: a re-registration without it (a Personal root made private) drops it
      const row: Record<string, unknown> = { ...(have?.row ?? {}) };
      if (p["space_owned"] === true) row["spaceOwned"] = true;
      else delete row["spaceOwned"];
      if (p["outside"] === true) row["outside"] = true;
      // whose agent folder this is: kept by a registration that says nothing, cleared by a null
      if (typeof p["agent_home"] === "string") {
        row["agentHome"] = p["agent_home"];
        if (p["agent_shut"] === true) row["agentShut"] = true;
        else delete row["agentShut"];
      } else if (p["agent_home"] === null) {
        delete row["agentHome"];
        delete row["agentShut"];
      }
      // a task for its own people: kept by a registration that says nothing, gone when it is put under something
      if (str(p["parent_id"]) !== undefined && str(p["parent_id"]) !== null) delete row["ownPeople"];
      else if (p["own_people"] === true) row["ownPeople"] = true;
      // who made it for its owner: set at the first registration, kept by every later one (a move or a label change re-registers without it)
      if (typeof p["made_by"] === "string" && row["madeBy"] === undefined) {
        row["madeBy"] = p["made_by"];
        if (typeof p["made_for"] === "string") row["madeFor"] = p["made_for"];
      }
      store.resources.set(id, {
        id,
        type,
        parentId: str(p["parent_id"]) ?? null,
        label: labelOf(Number(p["label"]) || 0),
        ownerId: str(p["owner_id"]) ?? null,
        holds: Number(p["holds"]) || 0,
        ...(Object.keys(row).length ? { row } : {}),
      });
      // a made-by grant (what an agent was given on a thing it made for a person) does not outlive the owner, and does not follow the thing above the agent's clearance
      if (have && (have.ownerId !== (str(p["owner_id"]) ?? null) || have.parentId !== (str(p["parent_id"]) ?? null)))
        dropMadeBy(store, id, have.ownerId !== (str(p["owner_id"]) ?? null));
      return true;
    }
    case "grant.created": {
      // the module's own shares emit `{ grantId, subject, resource, level }` and already hold the row; only a seeded row has `subject_kind`
      if (p["subject_kind"] === undefined) return false;
      const g = seededGrant(store, p, grantAt);
      if (!g || store.grants.has(g.id)) return false;
      store.grants.set(g.id, g);
      return true;
    }
    case "grant.revoked": {
      const id = str(p["grantId"]);
      // the maker's reach taken away (access.unshare on the row "made this for you"): the thing is no longer stamped as made by that agent; idempotent
      if (id?.startsWith("gnt_made")) return clearMadeBy(store, str(rec(rec(p)["resource"])["id"]) ?? "");
      if (!id || !store.grants.delete(id)) return false;
      return true;
    }
    case "principal.suspended":
      return setStatus(store, str(p["principalId"]), "suspended");
    case "principal.reactivated":
      return setStatus(store, str(p["principalId"]), "active");
    case "member.removed":
      return setStatus(store, str(p["personId"]), "removed");
    default:
      return (trashEvent(store, e)?.length ?? 0) > 0;
  }
}

function cursorOf(store: AccessStore): number {
  return store.fieldLabels.get(CURSOR) ?? 0;
}

/**
 * Fold events the store has not seen, in the order given. An event with a negative `seq` did not come from the log (the host's own boot-time resources): it is always applied and
 * never moves the cursor. Objects being created is the common case, so a batch of only `resource.created` writes just those rows (`touched`); anything else rewrites what changed in the
 * tables and asks for the snapshot to be built again (`rebuild`).
 */
/** `grantAt`: the time a folded grant is stamped with. The kept store passes 1, what the tables give back (`version`), so it holds exactly what a store read from them holds. */
function apply(
  db: Db,
  at: number,
  store: AccessStore,
  events: readonly LogEvent[],
  grantAt: number = at,
  /** how many Trash marks this call sets at most; the call with no host to call it again passes Infinity */
  step: number = TRASH_STEP,
): { touched: Set<string>; marks: Set<string>; rebuild: boolean } {
  let cursor = cursorOf(store),
    changed = false,
    onlyResources = true;
  const touched = new Set<string>();
  // the rows whose Trash mark moved: written like a registration, but nothing about who may see them changed, so the snapshot does not take them again
  const marks = new Set<string>();
  const idx = newTrashIndex(store, step);
  // marks queued by an earlier call are set first, as many as this call has room for
  for (const id of drainTrash(store, idx, false)) {
    changed = true;
    marks.add(id);
  }
  for (const e of events) {
    if (e.seq >= 0 && e.seq <= cursor) continue;
    // a boot-time registration (seq -1: the host's record types at every start) makes a resource that is missing and never changes one that exists: its label, owner, parent and
    // audience are whatever was set since, and the same event at every start reset them (review finding 5). An agent folder closed while the log took no writes does change it (unsaved_home)
    if (e.seq < 0 && e.type === "resource.created" && rec(e.payload)["unsaved_home"] !== true) {
      const id = str(rec(e.payload)["id"]) ?? "",
        have = store.resources.get(id);
      // a mark only (hostOwnedMarks: a registration in the Space owner's name from before the mark): set the mark on a resource that exists, never make one
      // a calendar connected to an outside service that was registered before the flag existed: set it, change nothing else (idempotent)
      if (rec(e.payload)["outside_only"] === true) {
        if (have && have.row?.["outside"] !== true) {
          store.resources.set(id, { ...have, row: { ...(have.row ?? {}), outside: true } });
          changed = true;
          touched.add(id);
        }
        continue;
      }
      // a file or folder that was put in Trash before the module kept the mark (the host reads Files' Trash rows at every start): set the mark, change nothing else (idempotent)
      if (rec(e.payload)["trash_only"] === true) {
        const root = str(rec(e.payload)["trash_root"]);
        if (root && setTrash(store, id, root, idx)) {
          changed = true;
          marks.add(id);
        }
        continue;
      }
      if (rec(e.payload)["mark_only"] === true) {
        if (have && have.row?.["spaceOwned"] !== true) {
          store.resources.set(id, { ...have, row: { ...(have.row ?? {}), spaceOwned: true } });
          changed = true;
          touched.add(id);
        }
        continue;
      }
      if (have) {
        // an existing resource keeps everything; only a missing mark is set (a record type registered before the mark)
        if (rec(e.payload)["space_owned"] === true && have.row?.["spaceOwned"] !== true) {
          store.resources.set(id, { ...have, row: { ...(have.row ?? {}), spaceOwned: true } });
          changed = true;
          touched.add(id);
        }
        continue;
      }
    }
    // Files' Trash events change a mark on the rows of the files and folders they name, nothing else: written like a registration (those rows only), the snapshot is not built again
    const marked = trashEvent(store, e, idx);
    if (marked) {
      if (marked.length) {
        changed = true;
        for (const id of marked) marks.add(id);
      }
      if (e.seq >= 0) cursor = e.seq;
      continue;
    }
    if (applyEvent(store, e, at, grantAt)) {
      changed = true;
      idx.kids = null; // a registration or a move: the children index is out of date
      idx.byRoot = null;
      if (e.type === "resource.created") {
        const id = str(rec(e.payload)["id"]);
        if (id) touched.add(id);
      } else onlyResources = false;
    }
    if (e.seq >= 0) cursor = e.seq;
  }
  const moved = cursor !== cursorOf(store);
  if (moved) store.fieldLabels.set(CURSOR, cursor);
  if (!changed && !moved) return { touched, marks, rebuild: false };
  store.bump();
  if (changed && !onlyResources) {
    store.persist(db);
    return { touched, marks, rebuild: true };
  }
  if (marks.size) store.persistMarks(db, marks);
  store.persistResources(db, touched, moved);
  return { touched, marks, rebuild: false };
}

/**
 * What access.sync keeps between calls for one daemon database: its own store, never handed to a handler, the snapshot it last answered, the resource rows that snapshot's row source
 * reads, and where the tables' write counter (migrations/0006_local_stamp.sql) stood after its own last write. Keyed on the database itself (host/src/ctx/db.ts rawDbOf), not the Space:
 * two daemons of one Space in one process, or two copies of one file, each have their own.
 */
interface Synced {
  store: AccessStore;
  snap: AccessSnapshot;
  rows: Map<string, ResourceRec>;
  stamp: number;
  plain: AccessSnapshot | null;
  /** How many times something other than a resource row changed in this kept store (a role, a person, a grant, a policy: the sync's rebuilds and a grant handler's change taken in). A writer's warm store is brought up to date from this one only while it has not moved. */
  nonRes: number;
  /** The grant changes handlers handed over (share, unshare, change a share), in order, numbered: a writer's warm store applies the ones after the number it noted. The last 256 are kept. */
  grantSeq: number;
  grantLog: { seq: number; del: string[]; put: GrantRec[] }[];
}
const SYNCED = new WeakMap<object, Synced>();
/** The snapshot the host decides with that goes with each kept store (it is changed in place beside the store). */
const KEPT_BY_STORE = new WeakMap<AccessStore, AccessSnapshot>();
/** How access.sync answered (tests read it): from the tables, by building the snapshot again from a kept store, or by changing the kept snapshot in place. */
/** Why a warm writer store could not be brought up to date from the kept store (tests and the guard read it). */
export const tailRefused = { store: 0, nonRes: 0, stamp: 0, log: 0 };
/** What moved nonRes (the guard prints it): the sync's rebuilds (`events`: the event types that did it, counted) and a grant handler's change taken in. */
export const nonResBy: Record<string, number> = {};
export const syncCounts = { hydrated: 0, rebuilt: 0, inPlace: 0, sliced: 0, cold: 0, moved: 0, empty: 0 };

/** The tables migration 0006 gives a counter trigger. The sync counts its own writes against the counter, so a write to any other table would count a change no trigger saw. */
export const TRIGGERED: ReadonlySet<string> = new Set([
  "access_meta",
  "access_roles",
  "access_role_changes",
  "access_groups",
  "access_principals",
  "access_assignments",
  "access_grants",
  "access_resources",
  "access_policies",
  "access_actors",
  "access_fields",
  "access_local_cursor",
]);
/** Refuse a statement of the sync that is not one row change on a triggered table (review finding 2). */
export function mustBeTriggered(sql: string): void {
  const m = /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|DELETE\s+FROM|UPDATE(?:\s+OR\s+\w+)?)\s+"?([A-Za-z0-9_]+)"?/i.exec(
    sql,
  );
  if (!m || !TRIGGERED.has(m[1]!))
    throw new Error(`access.sync may write only the tables the write counter watches: ${sql.slice(0, 80)}`);
}

/** The tables' write counter, or null where migration 0006 has not run (no counter: nothing is kept). */
export function stampOf(db: Db): number | null {
  try {
    const n = (db.all(`SELECT "n" FROM access_local_stamp WHERE "id" = 1`)[0] as { n?: unknown } | undefined)?.n;
    return typeof n === "number" || typeof n === "bigint" ? Number(n) : null;
  } catch {
    return null;
  }
}

/** The authorize snapshot of a store, with the row source reading a copy of the resources taken now, so a reader still holding it never sees rows a later sync wrote. */
function build(store: AccessStore, space: string): { snap: AccessSnapshot; rows: Map<string, ResourceRec> } {
  const snap = withRoleGrants(store.snapshot(), store, space);
  const rows = new Map(store.resources);
  snap.rowSource = (id) => rowOfResource(rows.get(id));
  return { snap, rows };
}

/**
 * The first sync after a start (or after another writer moved the write counter) has no kept store, and reading the access tables whole held the event loop for seconds on a Space of 38,000 records.
 * Here the store is read in slices with a turn of the event loop between them, and kept (as syncKept would have kept it) when the write counter did not move meanwhile; syncKept then finds it and only
 * folds the events. If the counter moved, or the tables hold no roles yet (the seed path), nothing is kept and syncKept reads the tables as it always did.
 */
async function primeKept(ctx: AccessCtx, key: object): Promise<void> {
  const turn = (): Promise<void> => new Promise((done) => setImmediate(done));
  for (let tries = 0; tries < 2; tries++) {
    const before = stampOf(ctx.db);
    if (before === null) return;
    const kept = SYNCED.get(key);
    if (kept && kept.stamp === before) return;
    const read: Db = {
      all: (sql, ...args) => ctx.db.all(sql, ...args),
      run: () => ({ changes: 0 }),
      batch: <T>(fn: () => T): T => fn(),
    };
    const store = await loadStoreSliced(read, turn);
    if (!store) {
      syncCounts.empty++;
      return;
    }
    await freezeSliced(store); // sealing below finds the records frozen already
    await store.snapshotSliced(); // the snapshot is built with turns of the loop between its steps; sealing and keeping it below then find it built
    if (stampOf(ctx.db) !== before) continue; // another writer moved the tables while they were read: look again
    asKeptWriter(() => {
      const sealed = sealStore(store);
      const { snap, rows } = build(sealed, ctx.space);
      sealed.invalidate();
      syncCounts.sliced++;
      SYNCED.set(key, { store: sealed, snap, rows, stamp: before, plain: null, nonRes: 0, grantSeq: 0, grantLog: [] });
    });
    return;
  }
}

/**
 * access.sync on a daemon database. The kept store and snapshot are used only while the write counter stands exactly where this path's own last write left it: then nothing else (a
 * handler, a copy from another computer, plain SQL) has written an access row since, and the kept store holds what the tables hold. Otherwise the tables are read again, as every call did
 * before. The kept store is this path's alone: a handler's change that is not yet written (and may never be) cannot reach it. A batch that only registered objects puts those resources
 * into the kept snapshot in place (its epoch moves and its derived views are dropped, as the host's own fold does); any other change builds a new snapshot, as before.
 */
function syncKept(ctx: AccessCtx, key: object, events: readonly LogEvent[]): AccessSnapshot {
  return asKeptWriter(() => {
    let writes = 0;
    const db: Db = {
      all: (sql, ...args) => ctx.db.all(sql, ...args),
      run: (sql, ...args) => {
        mustBeTriggered(sql);
        const r = ctx.db.run(sql, ...args);
        writes += r.changes;
        return r;
      },
      batch: <T>(fn: () => T): T => (ctx.db.batch ? ctx.db.batch(fn) : fn()),
    };
    const before = stampOf(ctx.db);
    let kept = SYNCED.get(key);
    if (!kept) syncCounts.cold++;
    if (kept && kept.stamp !== before) {
      syncCounts.moved++;
      kept = undefined;
    }
    SYNCED.delete(key); // put back only once this call has written everything and checked the counter
    let complete = true;
    const store =
      kept?.store ??
      sealStore(
        loadStore(db, (ok) => {
          complete = ok;
        }),
      );
    if (!kept) syncCounts.hydrated++;
    const { touched, marks, rebuild } = apply(db, ctx.now(), store, events, 1);
    if (kept && rebuild) for (const e of new Set(events.map((x) => x.type))) nonResBy[e] = (nonResBy[e] ?? 0) + 1;
    let out: { snap: AccessSnapshot; rows: Map<string, ResourceRec> };
    let plain = kept?.plain ?? null;
    if (!kept || rebuild) {
      out = build(store, ctx.space);
      store.invalidate(); // the snapshot readers get through store.snapshot() has no role grants (as a handler's own store never had): it is built apart, when a reader first asks
      plain = null;
      if (kept) syncCounts.rebuilt++;
    } else {
      out = { snap: kept.snap, rows: kept.rows };
      for (const id of touched) {
        const r = store.resources.get(id);
        if (!r) continue;
        out.rows.set(id, r);
        out.snap.putResource(kernelResource(r));
        plain?.putResource(kernelResource(r));
      }
      // a Trash mark is read from the store; the row source holds the same record, the snapshot needs none of it
      for (const id of marks) {
        const r = store.resources.get(id);
        if (r) out.rows.set(id, r);
      }
      if (plain) store.adoptSnapshot(plain);
      syncCounts.inPlace++;
    }
    // every row write fires one counter step (the triggers are AFTER ... FOR EACH ROW; a write's `changes` counts the same rows), so anything else that wrote meanwhile shows as a difference
    const after = stampOf(ctx.db);
    // a seed whose write failed holds what the tables do not (review finding 3): answered once, never kept
    if (complete && before !== null && after !== null && after === before + writes)
      SYNCED.set(key, {
        store,
        snap: out.snap,
        rows: out.rows,
        stamp: after,
        plain,
        nonRes: (kept?.nonRes ?? 0) + (!kept || rebuild ? 1 : 0),
        grantSeq: kept?.grantSeq ?? 0,
        grantLog: kept?.grantLog ?? [],
      });
    KEPT_BY_STORE.set(store, out.snap);
    return out.snap;
  });
}

/**
 * The read view for a capability that only reads (projections.ts readOnly): the kept store, brought up to the tables first when anything else wrote since, with a snapshot of its own (no
 * role grants, as a handler's store always answered). Null where there is no kept store (a test's own db, or a writer that wrote while this read): that caller reads the tables, as before.
 */
export function readViewOf(ctx: AccessCtx): AccessStore | null {
  const key = rawDbOf(ctx.db);
  if (!key) return null;
  let kept = SYNCED.get(key);
  if (!kept || stampOf(ctx.db) !== kept.stamp) {
    syncKept(ctx, key, []);
    kept = SYNCED.get(key);
    if (!kept) return null;
  }
  const k = kept;
  if (!k.plain)
    asKeptWriter(() => {
      k.plain = sealSnapshot(k.store.snapshot());
    });
  readCounts.views++;
  return k.store;
}
/** How often a read was answered from the read view (tests read it). */
export const readCounts = { views: 0 };

/**
 * A grant handler (share, unshare, change a share) changed grant rows and the write counter moved by exactly what it wrote since its own store was read: the kept store of this sync still holds what
 * the tables held then, so it takes the same change in place (store, host snapshot, reader snapshot) and moves its counter to where the handler left it. Any other write in between (the counter
 * differs) and the sync reads the tables again on its next run, as it always did. Nothing here runs unless the handler's change is already written.
 */
setGrantAdopter((ctx, change) => {
  const key = rawDbOf(ctx.db);
  const kept = key ? SYNCED.get(key) : undefined;
  if (!kept || kept.stamp !== change.loaded) return;
  asKeptWriter(() => {
    for (const id of change.del) {
      kept.store.grants.delete(id);
      kept.snap.revokeGrant(id);
      kept.plain?.revokeGrant(id);
    }
    for (const g of change.put) {
      kept.store.grants.set(g.id, structuredClone(g));
      kept.snap.putGrant(kernelGrant(g));
      kept.plain?.putGrant(kernelGrant(g));
    }
    kept.store.epoch = Math.max(kept.store.epoch, change.epoch);
    kept.store.invalidate();
    if (kept.plain) {
      kept.store.adoptSnapshot(kept.plain);
      if (change.store.isGrantView) change.store.adoptSnapshot(kept.plain);
    }
  });
  kept.stamp = change.after;
  // the change is numbered and kept, for a writer's warm store that never saw it (it applies the changes after the number it noted)
  kept.grantLog.push({ seq: ++kept.grantSeq, del: [...change.del], put: change.put.map((g) => structuredClone(g)) });
  if (kept.grantLog.length > 256) kept.grantLog.splice(0, kept.grantLog.length - 256);
});

/**
 * A writer changed only resource rows (a folder made to follow its record) and the write counter moved by exactly what it wrote: the kept store takes the same rows in place, as it takes a registered
 * object (applyEvent), and moves its counter to where the writer left it. Any other write in between and the sync reads the tables again on its next run.
 */
setResourceAdopter((ctx, change) => {
  const key = rawDbOf(ctx.db);
  const kept = key ? SYNCED.get(key) : undefined;
  if (!kept || kept.stamp !== change.loaded) return;
  const recs: ResourceRec[] = [];
  for (const id of change.ids) {
    const r = change.store.resources.get(id);
    if (!r) return; // a row removed: the sync reads the tables
    recs.push(structuredClone(r));
  }
  asKeptWriter(() => {
    for (const r of recs) {
      kept.store.resources.set(r.id, r);
      kept.rows.set(r.id, r);
      kept.snap.putResource(kernelResource(r));
      kept.plain?.putResource(kernelResource(r));
    }
    kept.store.epoch = Math.max(kept.store.epoch, change.store.epoch);
    kept.store.invalidate();
    if (kept.plain) kept.store.adoptSnapshot(kept.plain);
  });
  kept.stamp = change.after;
});

/**
 * The store a grant handler works on: a view of the kept store (see AccessStore.grantView), brought up to the tables first when anything else wrote since, with the reader snapshot of the kept store as
 * its snapshot. Null where there is no kept store (a test's own db, or a writer that wrote while this one ran): the handler then reads the tables, as before.
 */
function writerViewOf(ctx: AccessCtx): AccessStore | null {
  const key = rawDbOf(ctx.db);
  if (!key) return null;
  let kept = SYNCED.get(key);
  if (!kept || stampOf(ctx.db) !== kept.stamp) {
    syncKept(ctx, key, []);
    kept = SYNCED.get(key);
    if (!kept) return null;
  }
  const k = kept;
  if (!k.plain)
    asKeptWriter(() => {
      k.plain = sealSnapshot(k.store.snapshot());
    });
  const v = AccessStore.grantView(k.store, k.plain!);
  setLoadStamp(v, k.stamp);
  return v;
}
setWriterView(writerViewOf);

setReadView(readViewOf);
setSyncTail({
  tail(ctx) {
    const key = rawDbOf(ctx.db);
    const kept = key ? SYNCED.get(key) : undefined;
    const version = kept ? mapVersion(kept.store.resources) : undefined;
    return kept && version !== undefined
      ? { store: kept.store, nonRes: kept.nonRes, version, stamp: kept.stamp, grantSeq: kept.grantSeq }
      : null;
  },
  /**
   * The resources that changed in the kept store since `from`, as the kept store holds them now (null: the resource was removed), or null when that cannot be said: the kept store is another one, anything
   * but a resource row changed in it since (nonRes), the tables were written by anyone but this sync and the handlers that hand their change over (the counter is not where the kept store left it), or the
   * log of the resource map no longer reaches back.
   */
  since(ctx, from) {
    const key = rawDbOf(ctx.db);
    const kept = key ? SYNCED.get(key) : undefined;
    if (!kept || kept.store !== from.store) return (tailRefused.store++, null);
    if (kept.nonRes !== from.nonRes) return (tailRefused.nonRes++, null);
    if (stampOf(ctx.db) !== kept.stamp) return (tailRefused.stamp++, null);
    const ids = mapChangesSince(kept.store.resources, from.version);
    if (!ids) return (tailRefused.log++, null);
    // the grant changes after the one noted must all be there, in order
    const grants = kept.grantLog.filter((g) => g.seq > from.grantSeq);
    if (grants.length !== kept.grantSeq - from.grantSeq) return (tailRefused.log++, null);
    return {
      resources: [...new Set(ids)].map((id) => [id, kept.store.resources.get(id) ?? null] as const),
      grants: grants.map((g) => ({ del: g.del, put: g.put })),
    };
  },
});
setDecisionView((store) => KEPT_BY_STORE.get(store) ?? null);

/** The kept store of access.sync, while the tables still hold exactly what it holds; null otherwise. Only for reads that change nothing. */
function keptStore(ctx: AccessCtx): AccessStore | null {
  const key = rawDbOf(ctx.db);
  const kept = key ? SYNCED.get(key) : undefined;
  return kept && stampOf(ctx.db) === kept.stamp ? kept.store : null;
}

/**
 * The rol_* role an older event names by its old built-in name, for the roles a person can be removed from. Not "owner": the Space owner is never removed, and a Space seeded with the old
 * names keeps the owner's grants under "owner".
 */
const LEGACY_ROLE: Readonly<Record<string, string>> = {
  admin: "rol_admin",
  manager: "rol_developer",
  member: "rol_member",
  temp: "rol_guest",
};
/**
 * What was filed under a deleted agent (a task in no project that it had) must not be left under a resource that is gone: nobody could open it. An agent everybody could use leaves it where that agent
 * was, in the Space. Otherwise it goes to the agent's owner alone, so what was private with the agent does not open to others. Read before the agent's grants are deleted.
 */
function handOnWhatLivedUnder(ctx: AccessCtx, agentId: string): void {
  const store = storeOf(ctx);
  const agent = store.resources.get(agentId);
  if (!agent) return;
  const parent = store.snapshot().openToEveryone(agentId, ctx.now()) ? agent.parentId : null;
  tryRun(
    ctx.db as never,
    `UPDATE access_resources SET parent_id = ?, owner_id = ?, row_json = json_set(row_json, '$.parent_id', ?, '$.owner_id', ?) WHERE parent_id = ?`,
    parent,
    agent.ownerId,
    parent,
    agent.ownerId,
    agentId,
  );
}
export const hostCalls = {
  /** A fresh start moves an agent's folder: see handlers/fresh-start.ts. */
  "access.fresh_start_move": (ctx: Ctx, i: Parameters<typeof freshStartAccess>[1]) => freshStartAccess(ctx, i),
  /** Once at the start: folders that were moved out of their project before that was refused, see handlers/strays.ts. */
  "access.strays": (ctx: Ctx, i: Parameters<typeof strays>[1]) => strays(ctx as never, i),
  "access.tie_back": (ctx: Ctx, i: Parameters<typeof tieBack>[1]) => tieBack(ctx as never, i),
  /**
   * Delete for good (F77): every grant where the agent is the one given access or the thing access is given to, its group memberships and role assignments, its own folder's resource row, and its principal row.
   * The tombstone in the agents module keeps its id from being used again; the audit log keeps who did what.
   */
  "access.erase_agent": (ctx: Ctx, i: { agentId: string; folderId?: string; dry?: boolean }): Record<string, never> => {
    if (i.dry === true) return {};
    const db = ctx.db as never;
    // its folder's row goes, and with it the way up from every file in it
    const inside = tryAll(db, `WITH RECURSIVE under(id) AS (SELECT id FROM access_resources WHERE id = ? UNION SELECT r.id FROM access_resources r JOIN under ON r.parent_id = under.id) SELECT id FROM under`, i.folderId ?? "");
    leaving([i.agentId, ...inside.map((r) => String(r["id"]))]);
    handOnWhatLivedUnder(ctx as unknown as AccessCtx, i.agentId);
    tryRun(
      db,
      `DELETE FROM access_grants WHERE (subjectKind = 'agent' AND subjectId = ?) OR (resourceType = 'agent' AND resourceId = ?)`,
      i.agentId,
      i.agentId,
    );
    if (i.folderId)
      tryRun(db, `DELETE FROM access_grants WHERE resourceType = 'folder' AND resourceId = ?`, i.folderId);
    tryRun(db, `DELETE FROM access_assignments WHERE holder = ?`, i.agentId);
    tryRun(db, `DELETE FROM access_resources WHERE (type = 'agent' AND id = ?) OR id = ?`, i.agentId, i.folderId ?? "");
    tryRun(db, `DELETE FROM access_principals WHERE id = ?`, i.agentId);
    tryRun(db, `DELETE FROM access_actors WHERE id = ?`, i.agentId);
    tryRun(db, `DELETE FROM access_acl WHERE person = ? OR entity_id = ?`, i.agentId, i.agentId);
    return {};
  },
  /** Who an outside tool is when it presents its long-lived credential: the active actor holding it, or none. Host only; the credential is compared by hash and never stored in clear. */
  "access.actor_by_credential": async (
    ctx: Ctx,
    input: { credential: string },
  ): Promise<{ actorId: string } | null> => {
    // asked on every request an outside tool makes with its credential: the kept store of access.sync when the tables have not moved since (this reads, and changes nothing)
    const store = keptStore(ctx as unknown as AccessCtx) ?? storeOf(ctx as unknown as AccessCtx);
    const bytes = new TextEncoder().encode(input.credential);
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
    const actor = [...store.actors.values()].find((a) => a.credHash === digest && a.status === "active");
    return actor ? { actorId: actor.id } : null;
  },
  /** Fold events the store has not seen and answer the authorize snapshot, in one call so a commit pays for one pass over the tables. */
  /** Read the kept store in slices ahead of the first access.sync (the host asks before it), so that sync only folds events. Answers whether it kept one. */
  "access.prime": async (ctx: Ctx): Promise<boolean> => {
    const actx = ctx as unknown as AccessCtx;
    const key = rawDbOf(actx.db);
    if (!key) return false;
    await primeKept(actx, key);
    return SYNCED.has(key);
  },
  /** How many Trash marks are still queued (a folder of many thousand files is marked in steps): the host calls access.sync with no events until it is 0. */
  "access.trash_pending": (ctx: Ctx): number => {
    const key = rawDbOf((ctx as unknown as AccessCtx).db);
    const kept = key ? SYNCED.get(key) : undefined;
    return kept ? pendingTrash(kept.store) : 0;
  },
  "access.sync": (ctx: Ctx, input: { events: LogEvent[] }): AccessSnapshot => {
    const actx = ctx as unknown as AccessCtx;
    const key = rawDbOf(actx.db);
    if (key) return syncKept(actx, key, input.events);
    // a db handle the host did not make (a test's own): the store of that handle, as before
    const store = storeOf(actx);
    apply(actx.db, actx.now(), store, input.events, actx.now(), Number.POSITIVE_INFINITY);
    return withRoleGrants(store.snapshot(), store, actx.space);
  },
  /** Files has already authorized folder.settings; this internal seam keeps Personal Spaces out of the public Team-only labels.set gate. */
  "access.set_resource_label": (ctx: Ctx, input: { resource: { type: string; id: string }; label: Label }): boolean => {
    if (ctx.origin !== "hook" || ctx.depth !== 0)
      throw fail("permission.no_grant", ctx.trace.traceId, { message: "Only the server itself may do that." });
    const actx = ctx as unknown as AccessCtx;
    const store = storeOf(actx);
    const resource = store.resources.get(input.resource.id);
    if (!resource || resource.type !== input.resource.type) return false;
    if (resource.label === input.label) return false;
    resource.label = input.label;
    changed(actx, store, "label");
    return true;
  },
  /** Somebody is taken out of a channel: see taken-out.ts. */
  "access.taken_out": takenOut,
  "access.project_taken_out": projectTakenOut,
  /** Ruling 88: a resource changes owner (an agent's folder follows its owner). The previous owner keeps nothing on it: their direct grants on the resource go too. Answers whether anything moved. */
  "access.transfer_ownership": (
    ctx: Ctx,
    input: { resource?: { type: string; id: string }; resources?: Array<{ type: string; id: string }>; from: string; to: string; by?: string },
  ): boolean => {
    // host only: it moves ownership and drops grants. The host runs it at depth 0 with origin "hook"; a module reaching it through ctx.call arrives deeper, and the gateway has no route to it.
    if (ctx.origin !== "hook" || ctx.depth !== 0)
      throw fail("permission.no_grant", ctx.trace.traceId, { message: "Only the server itself may do that." });
    const actx = ctx as unknown as AccessCtx;
    const store = storeOf(actx);
    const found = (input.resources ?? (input.resource ? [input.resource] : [])).flatMap((ref) => {
      const r = store.resources.get(ref.id);
      return r && r.type === ref.type ? [r] : [];
    });
    // somebody pressed "hand over" (the host's own moves name nobody): a private agent is handed over by its person only. All are asked about before any moves
    for (const r of found) {
      const only = input.by === undefined ? null : keptByItsPerson(store, r);
      if (only !== null && only !== input.by)
        throw fail("permission.no_grant", ctx.trace.traceId, {
          message: "Only the person this agent belongs to hands it over.",
        });
    }
    let moved = false;
    for (const r of found) moved = handOver(actx, store, r, input.from, input.to) || moved;
    // saved once for the whole list: somebody who leaves may hold thousands of files
    if (moved) changed(actx, store, "assignment");
    return moved;
  },
  /** The authorize snapshot as the tables hold it now (a share, a revoke or a role change made by a capability is already there). */
  "access.snapshot": (ctx: Ctx): AccessSnapshot => {
    const a = ctx as unknown as AccessCtx;
    const store = storeOf(a);
    return withRoleGrants(store.snapshot(), store, a.space);
  },
};

export const consumers = {
  /** Somebody asked for access: the people who may decide get their card (handlers/request-cards.ts). */
  "access.request_cards": { on: ["access.requested"], run: cardsFor },
};
