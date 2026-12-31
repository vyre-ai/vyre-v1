// Projects: every project record has its own folder in Files under Projects (the owner's ask: "shouldn't new projects automatically get a folder?").
// The record's `folder` field is the one link; nothing else stores it. projects.create already makes its folder and writes the field, so that path is left alone. A project record made any
// other way (the Records page, an import, an agent, a Journey) gets its folder here, from the `record.created` event, and the boot sweep adopts any that still have none (adoptRecord).
//   create    Files > Projects > <name>; a clash takes "<name> 2", "<name> 3". The create call carries a key built from the record id, so a retried event finds the same folder.
//   rename    the folder follows the title. A folder that holds the title plus a clash number ("Plan 2") is already right and stays.
//   trash     a person moved the record to Trash: its folder goes to Trash with its files (onProjectDeleted); after an agent's delete the folder stays. Restore brings both back. Nothing is purged.
//   access    for a record with no projects row, the folder gets the record's own grants (who may see or edit the project may see or edit the folder), plus the lead (and the maker, with a source of its own) at Manage.
//             The grants carry the source `projfolder:<recordId>` so they are replaced as a set. A project with a projects row already has its roles written on the folder (applyRole).
//             In a Personal Space the owner sees everything and no grant is written.
import { UNIT_MS, loopYield } from "../../../lib/loop-budget.ts";
import { tieStrays } from "./stray-folders.ts";
import { call, codeOf, ensure, followProject, followRecord, kindOfPrincipal, moveOfRecord, projectByRecord, tolerant } from "../projections.ts";
import type { ProjectsCtx } from "../projections.ts";
import { ifNobodyElse } from "./making.ts";
import { folderNameOf } from "./names.ts";
import { makeProject, projectsRoot } from "./project.ts";
import { joinSecondFolders } from "./second-folders.ts";
import type { Role } from "../projections.ts";
import type { Made } from "./project.ts";

export { folderNameOf };

interface FolderOut {
  folderId: string;
  name: string;
}
export interface HookEvent {
  name: string;
  payload: Record<string, unknown>;
  actor?: string;
  /** set by the host when a Run, somebody outside the Space, or an agent (also an outside app acting as its person) made the change (host/src/daemon/consumers.ts) */
  runId?: string;
  outsider?: boolean;
  byAgent?: { agentId?: string; person?: string };
  /** for a change an agent made: may this file open with the record, in that folder (host/src/daemon/record-file-lock.ts)? */
  mayOpen?: (fileId: string, folderId?: string) => Promise<boolean>;
}

const MAX_CLASH = 200;
const LEVELS = ["view", "use", "edit", "manage"] as const;
const rank = (l: unknown): number => LEVELS.indexOf(l as (typeof LEVELS)[number]);
const fstr = (v: unknown): string | undefined => (typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined);
const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const sourceTag = (recordId: string): string => `projfolder:${recordId}`;

const titleOf = (fields: Record<string, unknown>): string => folderNameOf(fields["title"] ?? fields["name"]);

type TypeDefOf = { template?: string; fields?: Array<{ key: string; type?: string; kind?: string }> };
/** The type a record event is about, read once for the event (it was read twice, and it is the whole type: 578 fields for a firm's matter). `undefined` when it cannot be read. */
async function typeDefOf(ctx: ProjectsCtx, type: unknown): Promise<TypeDefOf | undefined> {
  if (typeof type !== "string") return undefined;
  try {
    return (await call<{ type?: TypeDefOf }>(ctx, "schema.types.get", { type })).type;
  } catch {
    return undefined;
  }
}

/** Is this record type a project type (the Project template or one cloned from it)? */
async function isProjectType(ctx: ProjectsCtx, type: unknown): Promise<boolean> {
  return (await typeDefOf(ctx, type))?.template === "project";
}

async function recordFields(
  ctx: ProjectsCtx,
  type: string,
  recordId: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    return (
      (await call<{ record?: { fields?: Record<string, unknown> } }>(ctx, "records.get", { type, recordId })).record
        ?.fields ?? {}
    );
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return undefined;
    throw e;
  }
}

/** The folder the server itself made for this record, remembered here because the record's field can be changed by whoever may edit the record. */
function madeFolder(ctx: ProjectsCtx, recordId: string): string | undefined {
  ctx.db.run(RECORD_FILES_TABLE);
  const row = ctx.db.all("SELECT folder_id FROM projects_record_files WHERE record_id = ?", recordId)[0] as
    | { folder_id?: string }
    | undefined;
  return row?.folder_id;
}
function keepMadeFolder(ctx: ProjectsCtx, recordId: string, folderId: string): void {
  ctx.db.run(RECORD_FILES_TABLE);
  ctx.db.run("INSERT OR REPLACE INTO projects_record_files (record_id, folder_id) VALUES (?, ?)", recordId, folderId);
}

/**
 * The folder of a record, as far as the server may use it: the project's own row first, else the one the `folder` field names, if that is really this record's. The server may open, rename and share any
 * folder, and whoever may edit the record can write any id into the field, so the field alone proves nothing. It counts when the server made that folder for this record, or when the folder follows the
 * record, which only somebody who may manage the folder can set. In a Personal Space there is nobody to keep a folder from.
 */
async function folderOfRecord(ctx: ProjectsCtx, recordId: string, named: string | undefined): Promise<string | undefined> {
  ensure(ctx.db);
  const own = projectByRecord(ctx.db, recordId)?.folderId;
  if (own) return own;
  if (!named || madeFolder(ctx, recordId) === named) return named;
  if ((await tolerant<{ kind?: string }>(ctx, "spaces.matrix", {}, {})).kind === "personal") return named;
  try {
    const at = await call<{ inherits?: string }>(ctx, "access.shares_of", { resource: { type: "folder", id: named } });
    if (at.inherits === recordId) return named;
  } catch (e) {
    const code = codeOf(e);
    if (code !== "validation.not_found" && !code.startsWith("permission.")) throw e;
  }
  ctx.log.warn("projects: a record names a folder that is not its own, so it is not used", { recordId, folderId: named });
  return undefined;
}

/** Make Projects/<name> for a record whose folder field is empty and write its id into the field. A record that already has a folder is left alone, and so is one whose project is being made this moment: that makes the folder. Returns the folder id, or undefined when none was made. */
export function ensureFolder(ctx: ProjectsCtx, type: string, recordId: string, by?: string): Promise<string | undefined> {
  return ifNobodyElse(ctx.space, recordId, () => makeFolder(ctx, type, recordId, by));
}

async function makeFolder(
  ctx: ProjectsCtx,
  type: string,
  recordId: string,
  by?: string,
): Promise<string | undefined> {
  const fields = await recordFields(ctx, type, recordId);
  if (!fields) return undefined;
  if (fstr(fields["folder"])) return undefined;
  const root = await projectsRoot(ctx);
  const base = titleOf(fields);
  let folderId: string | undefined;
  for (let n = 1; n <= MAX_CLASH && !folderId; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    const key = `prj-recfolder:${recordId}:${n}`;
    try {
      folderId = (
        await call<{ folder: FolderOut }>(
          ctx,
          "files.folder.create",
          { parentId: root, name, idempotencyKey: key },
          { idempotencyKey: key },
        )
      ).folder.folderId;
    } catch (e) {
      if (codeOf(e) !== "validation.duplicate") throw e;
    }
  }
  if (!folderId) throw new Error("No free folder name for this project.");
  keepMadeFolder(ctx, recordId, folderId);
  await call(ctx, "records.update", { type, recordId, patch: { folder: folderId } });
  await followRecord(ctx, folderId, recordId);
  await syncAccess(ctx, type, recordId, folderId, by, fields);
  return folderId;
}

type Share = { subject: { kind: string; id: string }; level: string };
/**
 * Who a record itself is shared with for good. A share with a limit (an end date, some fields or rows only) is left out: a role and a copy on the folder have no limits, so it would become more than was
 * given. What somebody holds on the whole Space is left out too; it already reaches the project by itself.
 */
function lastingShares(recordId: string, out: SharesOut): Share[] {
  return (out.shares ?? []).flatMap(({ grant: g }) => {
    if (!g?.subject?.kind || !g.subject.id || !g.level) return [];
    if (g.resource?.id !== undefined && g.resource.id !== recordId) return [];
    const limited = Object.keys(g.conditions ?? {}).some((k) => k !== "export" && k !== "reshare");
    return limited ? [] : [{ subject: { kind: g.subject.kind, id: g.subject.id }, level: g.level }];
  });
}
type SharesOut = {
  shares?: Array<{
    grant?: {
      subject?: { kind?: string; id?: string };
      resource?: { id?: string };
      level?: string;
      conditions?: Record<string, unknown>;
    };
  }>;
};

/**
 * Adopt a project record that has no project behind it (made by the old Records New, an import, an agent): it becomes a real project with its folder (the one it has, or a new one under
 * Projects) and its one channel, and its people become roles: the record's Lead leads, who could edit it is a Member, who could only read it is a Guest. The grants the folder got from
 * ensureFolder's mirror are dropped, for the roles now say who may open it. Not a capability: no input of projects.create changes, so nothing is regenerated. Idempotent: a record that already
 * has a project is left alone, and a retry reuses the channel and folder through the keys built from the record id. One that somebody else is at work on is left to them.
 */
export function adoptRecord(ctx: ProjectsCtx, type: string, recordId: string): Promise<Made | undefined> {
  return ifNobodyElse(ctx.space, recordId, () => adopt(ctx, type, recordId));
}

async function adopt(ctx: ProjectsCtx, type: string, recordId: string): Promise<Made | undefined> {
  ensure(ctx.db);
  if (projectByRecord(ctx.db, recordId)) return undefined;
  if (moveOfRecord(ctx.db, recordId)) return undefined; // a channel is becoming this project, and it is finished there (from-channel.ts)
  const fields = await recordFields(ctx, type, recordId);
  if (!fields) return undefined;
  const folderId = await folderOfRecord(ctx, recordId, fstr(fields["folder"]));
  const named = fstr(fields["lead"]);
  const roles = new Map<string, Role>();
  let manages = false;
  // a refusal is not "nobody": the page stays as it is and the next sweep tries again, or its people would be lost without a word
  const shares = await call<SharesOut>(ctx, "access.shares_of", { resource: { type: "record", id: recordId } });
  for (const { subject: sub, level } of lastingShares(recordId, shares)) {
    if (sub.kind !== "person" && sub.kind !== "agent" && sub.kind !== "group") continue;
    const role: Role = rank(level) >= rank("edit") ? "member" : "guest";
    if (roles.get(sub.id) !== "member") roles.set(sub.id, role);
    if (sub.id === named && level === "manage") manages = true;
  }
  const lead = named && manages ? named : await leadHandedTo(ctx, type, recordId, folderId, named);
  const here = new Map<string, boolean>();
  for (const id of [...roles.keys(), ...(lead ? [lead] : [])]) here.set(id, await isHere(ctx, id));
  // a person who is gone from the Space (removed, or never in it) cannot hold a role: the record is still adopted, without them
  const members: Array<{ principal: string; role: Role }> = [...roles]
    .filter(([id]) => id !== lead && here.get(id) !== false)
    .map(([principal, role]) => ({ principal, role }));
  const made = await makeProject(ctx, {
    type,
    title: titleOf(fields),
    stages: [],
    members,
    source: "new",
    key: `adopt:${recordId}`,
    ...(lead && lead.startsWith("usr_") && here.get(lead) !== false ? { lead } : {}),
    existing: { recordId, ...(folderId ? { folderId } : {}) },
  });
  // no roles were written on a folder somebody closed, so the grants it has are all that lets anyone in
  if (folderId && !made.folderClosed) {
    await tolerant(
      ctx,
      "access.unshare",
      { resource: { type: "folder", id: folderId }, source: sourceTag(recordId) },
      {},
    );
    await tolerant(
      ctx,
      "access.unshare",
      { resource: { type: "folder", id: folderId }, source: `projfolder-maker:${recordId}` },
      {},
    );
  }
  return made;
}

/** Whether a person, agent or group still exists in the Space: false only when the Space says it is gone (removed or unknown); a call that fails any other way does not decide. */
export async function isHere(ctx: ProjectsCtx, id: string): Promise<boolean> {
  const kind = kindOfPrincipal(id);
  if (!kind) return false;
  try {
    if (kind === "group") await call(ctx, "access.groups.get", { groupId: id });
    else {
      const got = await call<{ principal?: { status?: string } }>(ctx, "access.principals.get", {
        principal: { kind, id },
      });
      if (got.principal?.status === "removed") return false;
    }
    return true;
  } catch (e) {
    const code = codeOf(e);
    return !(
      code === "validation.not_found" ||
      code === "validation.bad_input" ||
      code === "validation.precondition_failed"
    );
  }
}

// ---- records the sweep cannot adopt -----------------------------------------------------------------------------------------------------------------------------------------------------
// A record that stays unadoptable (the Space refuses to make its project for a reason no retry cures) is marked, so the ten-minute sweep stops trying it and sweepNeeded stops counting it; the mark lapses after a day, so a cure is found.
const UNADOPTABLE_TABLE =
  "CREATE TABLE IF NOT EXISTS projects_unadoptable (record_id TEXT PRIMARY KEY, code TEXT NOT NULL, at INTEGER NOT NULL)";
const UNADOPTABLE_MS = 24 * 60 * 60_000;
function markedRecords(ctx: ProjectsCtx): Set<string> {
  ctx.db.run(UNADOPTABLE_TABLE);
  const rows = ctx.db.all("SELECT record_id, at FROM projects_unadoptable") as Array<{ record_id: string; at: number }>;
  const now = ctx.now();
  return new Set(rows.filter((r) => now - r.at < UNADOPTABLE_MS).map((r) => r.record_id));
}
function markUnadoptable(ctx: ProjectsCtx, recordId: string, code: string): void {
  ctx.db.run(UNADOPTABLE_TABLE);
  ctx.db.run(
    "INSERT OR REPLACE INTO projects_unadoptable (record_id, code, at) VALUES (?, ?, ?)",
    recordId,
    code,
    ctx.now(),
  );
}

/** The folder follows the title of the record. */
export async function followName(ctx: ProjectsCtx, type: string, recordId: string): Promise<void> {
  const fields = await recordFields(ctx, type, recordId);
  if (!fields) return;
  const folderId = await folderOfRecord(ctx, recordId, fstr(fields["folder"]));
  if (!folderId) return;
  let cur: string;
  try {
    cur = (await call<{ folder: FolderOut }>(ctx, "files.folder.get", { folderId })).folder.name;
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return;
    throw e;
  }
  const base = titleOf(fields);
  for (let n = 1; n <= MAX_CLASH; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (name === cur) return;
    try {
      await call(ctx, "files.folder.rename", { folderId, name });
      return;
    } catch (e) {
      if (codeOf(e) !== "validation.duplicate") throw e;
    }
  }
}

/**
 * The folder that goes to the Trash with this record and comes back with it: the project's own, or none. After a person's delete the server moves it without asking anybody (onProjectDeleted), and the record's
 * `folder` field can be changed by whoever may edit the record, so the field alone never decides: the project's own row comes first, and the folder has to lie directly under Projects, belong to no
 * other project and not be the one that holds the files of all other records. Any other folder stays where it is.
 */
async function ownFolder(ctx: ProjectsCtx, recordId: string, linked: string | undefined): Promise<string | undefined> {
  const folderId = await folderOfRecord(ctx, recordId, linked);
  if (!folderId) return undefined;
  let at: { name: string; parentId?: string };
  try {
    at = (await call<{ folder: { name: string; parentId?: string } }>(ctx, "files.folder.get", { folderId })).folder;
  } catch (e) {
    if (codeOf(e) === "validation.not_found") return undefined;
    throw e;
  }
  const others = ctx.db.all(
    `SELECT 1 FROM projects_project WHERE "folderId" = ? AND "recordId" <> ? LIMIT 1`,
    folderId,
    recordId,
  );
  if (others.length === 0 && at.name !== RECORD_FILES && at.parentId === (await projectsRoot(ctx))) return folderId;
  ctx.log.warn("projects: a folder that is not the project's own stayed where it is", { recordId, folderId });
  return undefined;
}

/** Trash or restore the folder with its record. A folder that is gone, or a call that waits for a person's yes, is not an error here: tried again it would only ask once more. */
async function moveWithRecord(
  ctx: ProjectsCtx,
  cap: "files.folder.delete" | "files.folder.restore",
  recordId: string,
  linked: string | undefined,
): Promise<void> {
  const folderId = await ownFolder(ctx, recordId, linked);
  if (!folderId) return;
  try {
    await call(ctx, cap, { folderId });
  } catch (e) {
    const code = codeOf(e);
    if (
      code === "validation.not_found" ||
      code === "permission.needs_approval" ||
      code === "permission.on_hold" ||
      code === "validation.precondition_failed"
    ) {
      ctx.log.warn("projects: a project folder was not moved with its record", { cap, folderId, code });
      return;
    }
    throw e;
  }
}

/**
 * The person a record's lead field may hand the folder to, or nobody. Writing a name in the field is a change any editor of the record may make, so it lets somebody in only when whoever wrote it
 * has full control of the folder (or is making it now). Without this a member makes themself lead and opens a closed folder (guard, 31 Dec 2026).
 */
async function leadHandedTo(
  ctx: ProjectsCtx,
  type: string,
  recordId: string,
  folderId: string,
  lead: string | undefined,
  maker?: string,
): Promise<string | undefined> {
  if (!lead?.startsWith("usr_")) return undefined;
  const { source } = await call<{ source?: { actor?: unknown } }>(ctx, "records.value_source", { type, recordId, field: "lead" });
  const writer = source?.actor;
  if (typeof writer !== "string" || !writer.startsWith("usr_")) return undefined;
  if (writer === maker) return lead;
  const got = await tolerant<{ decision?: { effect?: string } }>(
    ctx,
    "access.check",
    { principal: { kind: "person", id: writer }, action: { perm: "files.write", level: "manage" }, resource: { type: "folder", id: folderId } },
    {},
  );
  return got.decision?.effect === "allow" ? lead : undefined;
}

/** Who should hold the folder, from the record's shares as they are now, and the lead at Manage. */
async function wantedOn(
  ctx: ProjectsCtx,
  type: string,
  recordId: string,
  lead: string | undefined,
): Promise<Map<string, { subject: { kind: string; id: string }; level: string }>> {
  const want = new Map<string, { subject: { kind: string; id: string }; level: string }>();
  const add = (subject: { kind: string; id: string }, level: string): void => {
    if (subject.kind === "link") return;
    const k = `${subject.kind}:${subject.id}`;
    const have = want.get(k);
    if (!have || rank(level) > rank(have.level)) want.set(k, { subject, level });
  };
  const shares = await tolerant<SharesOut>(ctx, "access.shares_of", { resource: { type: "record", id: recordId } }, {});
  for (const s of lastingShares(recordId, shares)) if (rank(s.level) >= 0) add(s.subject, s.level);
  if (lead) add({ kind: "person", id: lead }, "manage");
  return want;
}

/**
 * Mirror the grants of the record onto the folder (see the header). It reads the record's shares and then awaits its writes, so a share taken off the record meanwhile (access.unshare also takes
 * the copy away in its own call) could be written back by a write planned from the older read. So once the writes are done it reads the shares again and takes away every copy the record no
 * longer gives, or lowers it. A revoke that lands before the second read is seen by it; one that lands after finds the copy there and removes it itself. Either way no copy outlives its share.
 */
export async function syncAccess(
  ctx: ProjectsCtx,
  type: string,
  recordId: string,
  folderId: string,
  by?: string,
  known?: Record<string, unknown>,
): Promise<void> {
  ensure(ctx.db);
  if (projectByRecord(ctx.db, recordId)) return;
  const matrix = await tolerant<{ kind?: string }>(ctx, "spaces.matrix", {}, {});
  if (matrix.kind === "personal") return;
  const fields = known ?? (await recordFields(ctx, type, recordId)) ?? {};
  const source = sourceTag(recordId);
  const resource = { type: "folder", id: folderId };
  const mine = await tolerant<{ grants?: Array<{ id: string; subject: { kind: string; id: string }; level: string }> }>(
    ctx,
    "access.grants.list",
    { resource, source },
    {},
  );
  // a lead who holds it as lead already keeps it: whoever handed it over may not have full control any more. Asked before anything is taken away, so a lead can pass it on
  const named = fstr(fields["lead"]);
  const holds = (mine.grants ?? []).some((g) => g.subject.id === named && g.level === "manage");
  const lead = holds ? named : await leadHandedTo(ctx, type, recordId, folderId, named, by);
  const want = await wantedOn(ctx, type, recordId, lead);
  const kept = new Set<string>();
  for (const g of mine.grants ?? []) {
    const k = `${g.subject.kind}:${g.subject.id}`;
    if (want.get(k)?.level === g.level && !kept.has(k)) kept.add(k);
    else await call(ctx, "access.unshare", { grantId: g.id });
  }
  // the maker keeps Manage for as long as the folder lives: a later sweep does not know who made the record, so this grant has a source the sweep never replaces
  if (by && by.startsWith("usr_")) {
    await call(
      ctx,
      "access.share",
      { resource, subject: { kind: "person", id: by }, level: "manage", source: `projfolder-maker:${recordId}` },
      { idempotencyKey: `prj-recfolder-maker:${recordId}:${by}:${globalThis.crypto.randomUUID()}` },
    );
  }
  for (const [k, w] of want) {
    if (kept.has(k)) continue;
    await call(
      ctx,
      "access.share",
      { resource, subject: w.subject, level: w.level, source },
      { idempotencyKey: `prj-recfolder-share:${recordId}:${k}:${w.level}:${globalThis.crypto.randomUUID()}` },
    );
  }
  // read again: what was taken off the record while the writes above ran does not stay on the folder
  const now = await wantedOn(ctx, type, recordId, lead);
  const after = await tolerant<{
    grants?: Array<{ id: string; subject: { kind: string; id: string }; level: string }>;
  }>(ctx, "access.grants.list", { resource, source }, {});
  for (const g of after.grants ?? []) {
    const w = now.get(`${g.subject.kind}:${g.subject.id}`);
    if (w && rank(g.level) <= rank(w.level)) continue;
    await call(ctx, "access.unshare", { grantId: g.id });
    if (w)
      await call(
        ctx,
        "access.share",
        { resource, subject: w.subject, level: w.level, source },
        {
          idempotencyKey: `prj-recfolder-share:${recordId}:${g.subject.kind}:${g.subject.id}:${w.level}:${globalThis.crypto.randomUUID()}`,
        },
      );
  }
}

const FOLLOWED = new WeakSet<object>();
const FOLLOW_SWEEP = "follow-all-v1";
/**
 * Once per boot: every record files folder and every project folder follows its record (access.audience_set follows), so a folder made before folders followed their records stops being open to people
 * who cannot see the record. Idempotent: setting the same parent again changes nothing.
 */
export async function followRecords(ctx: ProjectsCtx): Promise<void> {
  if (FOLLOWED.has(ctx.db)) return;
  ensure(ctx.db);
  ctx.db.run(RECORD_FILES_TABLE);
  // A folder made since folders follow their records follows from the start, so this sweep is a repair of old folders and runs to the end once, not at every start: on a firm of 275,000 rows it was
  // an access.audience_set for every folder at every start, each settling the Space's whole access view first, 30 to 56 s of work after the server listened. Bump the name to repeat it.
  ctx.db.run("CREATE TABLE IF NOT EXISTS projects_sweeps (name TEXT PRIMARY KEY, done_at INTEGER NOT NULL)");
  if (ctx.db.all("SELECT 1 FROM projects_sweeps WHERE name = ?", FOLLOW_SWEEP).length > 0) {
    FOLLOWED.add(ctx.db);
    return;
  }
  const pairs: Array<{ folder: string; record: string }> = [];
  for (const r of ctx.db.all("SELECT record_id, folder_id FROM projects_record_files") as Array<{
    record_id: string;
    folder_id: string;
  }>)
    pairs.push({ folder: r.folder_id, record: r.record_id });
  for (const r of ctx.db.all(
    `SELECT "recordId", "folderId" FROM projects_project WHERE "folderId" IS NOT NULL`,
  ) as Array<{ recordId: string; folderId: string }>)
    pairs.push({ folder: r.folderId, record: r.recordId });
  let all = true;
  for (const x of pairs) {
    await loopYield(UNIT_MS); // one folder at a time: the loop is given back when the work since it last ran has used a unit
    if (!(await followRecord(ctx, x.folder, x.record, { sweep: true }))) all = false;
  }
  // a folder that could not follow yet (a neighbour down, a refusal) leaves the sweep to run again at the next start
  if (all) ctx.db.run("INSERT OR IGNORE INTO projects_sweeps (name, done_at) VALUES (?, ?)", FOLLOW_SWEEP, Date.now());
  FOLLOWED.add(ctx.db);
}

const PROJECTS_FOLLOWED = new WeakSet<object>();
const PROJECT_SWEEP = "follow-projects-v1";
/** Once: every project made before projects followed their records follows its record now. Its own sweep name, so the folder sweep above is not run again. One that cannot follow yet is tried at the next start. */
export async function followProjects(ctx: ProjectsCtx): Promise<void> {
  if (PROJECTS_FOLLOWED.has(ctx.db)) return;
  ensure(ctx.db);
  ctx.db.run("CREATE TABLE IF NOT EXISTS projects_sweeps (name TEXT PRIMARY KEY, done_at INTEGER NOT NULL)");
  if (ctx.db.all("SELECT 1 FROM projects_sweeps WHERE name = ?", PROJECT_SWEEP).length === 0) {
    let all = true;
    for (const r of ctx.db.all(`SELECT "projectId", "recordId" FROM projects_project`) as Array<{
      projectId: string;
      recordId: string;
    }>) {
      await loopYield(UNIT_MS);
      if (!(await followProject(ctx, r.projectId, r.recordId))) all = false;
    }
    if (all) ctx.db.run("INSERT OR IGNORE INTO projects_sweeps (name, done_at) VALUES (?, ?)", PROJECT_SWEEP, ctx.now());
  }
  PROJECTS_FOLLOWED.add(ctx.db);
}

/** The consumer: record events for project types. */
/** The Space file ids a value names: "fil_..", { fileId }, or a list of them. */
export function fileIdsOf(v: unknown): string[] {
  if (typeof v === "string") return v.startsWith("fil_") ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(fileIdsOf);
  const id = obj(v)["fileId"];
  return typeof id === "string" && id.startsWith("fil_") ? [id] : [];
}

/**
 * May whoever wrote the file's id into the record move that file? The server moves it with its own rights, and in the record's folder everybody who sees the record can read it. A form is let through: it
 * writes only files that were uploaded through it (modules/forms/handlers/submit.ts checkUploads).
 */
async function writerMayMove(ctx: ProjectsCtx, event: HookEvent, fileId: string): Promise<boolean> {
  const id = event.actor;
  if (!id) return false;
  if (id.startsWith("svc_form_")) return true;
  const kind = kindOfPrincipal(id) ?? "service";
  const person = event.byAgent?.person;
  const got = await call<{ decision?: { effect?: string } }>(ctx, "access.check", {
    principal: { kind, id },
    ...(person && person !== id ? { actingFor: { kind: "person", id: person } } : {}),
    action: { perm: "files.write", level: "edit" },
    resource: { type: "file", id: fileId },
  });
  return got.decision?.effect === "allow";
}

/** An agent named the file: may it open with this record, and in the very folder it would go to? Not known: no. */
async function agentsFileOpens(ctx: ProjectsCtx, event: HookEvent, at: { type: string; recordId: string; fileId: string }): Promise<boolean> {
  // the folder is made also when the file stays out: the agent is told to ask for the move there, and may not make that folder itself
  const { folderId } = await recordFilesFolder(ctx, { type: at.type, recordId: at.recordId }, event.actor);
  return (await event.mayOpen?.(at.fileId)) === true && folderId !== null && (await event.mayOpen?.(at.fileId, folderId)) === true;
}

/**
 * A file that lands in a files field of a record, whichever way it got there (the record page, a form that fills the record, an intake or portal upload, an agent, the API), is filed in the record's
 * files folder, so the Files tab shows it and the field still points at the same file: it is moved, never copied. A file that cannot be moved (gone, no access), or that the one who wrote it there may not
 * move, is left where it is. Only the first time a file is named in any record counts, whatever came of it: a colleague who later adds another file to the field, puts back an earlier version, undoes a
 * change or copies the record writes the same id again, and never chose to share that file.
 */
export async function fileFieldUploads(ctx: ProjectsCtx, event: HookEvent, known?: TypeDefOf): Promise<void> {
  if (event.name !== "record.created" && event.name !== "record.updated") return;
  const p = event.payload;
  const type = p["type"],
    recordId = p["recordId"];
  if (typeof type !== "string" || typeof recordId !== "string") return;
  const changed = obj(p["fields"]);
  const keys = Object.keys(changed);
  if (keys.length === 0) return;
  let def: TypeDefOf | undefined = known;
  if (def === undefined) {
    try {
      def = (await call<{ type?: TypeDefOf }>(ctx, "schema.types.get", { type })).type;
    } catch {
      return;
    }
  }
  const fileKeys = new Set(
    (def?.fields ?? [])
      .filter((f) => (f.type ?? f.kind) === "files" || (f.type ?? f.kind) === "file")
      .map((f) => f.key),
  );
  const ids = new Set<string>();
  const prev = obj(p["prev"]);
  for (const k of keys) {
    if (!fileKeys.has(k)) continue;
    const had = new Set(fileIdsOf(prev[k]));
    for (const id of fileIdsOf(changed[k])) if (!had.has(id)) ids.add(id);
  }
  if (ids.size > 0) ctx.db.run(NAMED_FILES_TABLE);
  for (const fileId of ids) {
    if (ctx.db.all("SELECT 1 FROM projects_named_files WHERE file_id = ?", fileId).length > 0) continue;
    try {
      if (!(await writerMayMove(ctx, event, fileId))) {
        ctx.log.warn("projects: a file on a record stayed where it is: whoever put it there may not move it", { recordId, fileId });
        continue;
      }
      if (event.byAgent && !(await agentsFileOpens(ctx, event, { type, recordId, fileId }))) {
        ctx.log.info("projects: a file an agent named in a record stayed where it was", { recordId, fileId });
        continue;
      }
      await fileIntoRecord(ctx, { type, recordId, fileId }, event.actor);
    } catch (e) {
      ctx.log.warn("projects: a file on a record was not filed in its folder", { recordId, fileId, error: codeOf(e) });
    } finally {
      // also when it was refused: that is the case that matters
      ctx.db.run("INSERT OR IGNORE INTO projects_named_files (file_id) VALUES (?)", fileId);
    }
  }
}

/** A person deleted it with their own hand: no agent, no outside app acting for them, no Automation or other Run, no guest. */
const byPersonsHand = (e: HookEvent): boolean =>
  e.actor?.startsWith("usr_") === true && e.byAgent === undefined && e.runId === undefined && e.outsider !== true;

/**
 * A person deleted a project: its own folder goes to the Trash with it and nobody is asked, for that person said yes to it (host/src/daemon/gate-nesting.ts lets only this consumer through).
 * After a delete by anybody else the folder stays where it is: an agent may put a record in the Trash without asking, but not a folder full of files, and a question the server asks in its own name cannot be
 * answered with a yes (the call then runs without the server's rights, invoke.ts `resume`). A person can delete the folder in Files, and a project that comes back finds it.
 */
export async function onProjectDeleted(ctx: ProjectsCtx, event: HookEvent): Promise<void> {
  if (event.name !== "record.deleted" || !byPersonsHand(event)) return;
  const { type, recordId, prev } = event.payload;
  if (typeof type !== "string" || typeof recordId !== "string") return;
  if ((await typeDefOf(ctx, type))?.template !== "project") return;
  // brought back before this ran: the folder stays
  if (await recordFields(ctx, type, recordId)) return;
  await moveWithRecord(ctx, "files.folder.delete", recordId, fstr(obj(prev)["folder"]));
}

export async function onRecordEvent(ctx: ProjectsCtx, event: HookEvent): Promise<void> {
  const p = event.payload;
  const type = p["type"],
    recordId = p["recordId"];
  if (typeof type !== "string" || typeof recordId !== "string") return;
  const def = await typeDefOf(ctx, type);
  await fileFieldUploads(ctx, event, def);
  if (def?.template !== "project") return;
  switch (event.name) {
    case "record.created":
      await ensureFolder(ctx, type, recordId, event.actor);
      return;
    case "record.updated": {
      await followName(ctx, type, recordId);
      // the folder follows the lead: whoever was replaced loses what they held only as lead, and what somebody shared with them stays
      const after = obj(p["fields"]);
      if (!("lead" in after) || fstr(after["lead"]) === fstr(obj(p["prev"])["lead"])) return;
      const fields = await recordFields(ctx, type, recordId);
      const f = fstr(fields?.["folder"]);
      if (fields && f) await syncAccess(ctx, type, recordId, f, undefined, fields);
      return;
    }
    case "record.restored": {
      const fields = await recordFields(ctx, type, recordId);
      await moveWithRecord(ctx, "files.folder.restore", recordId, fstr(fields?.["folder"]));
      return;
    }
    default:
      return;
  }
}

/**
 * The cheap look before a repeat of the sweep: is there a project-type record with an empty folder field, or more project records than projects behind them? Two counts, no scan. Anything left
 * unseen here (a failed event, a type that became a project type later, a cleared folder) is what the full sweep then mends.
 */
export async function sweepNeeded(ctx: ProjectsCtx): Promise<boolean> {
  ensure(ctx.db);
  const described = await tolerant<{ types?: Array<{ name?: string; key?: string; template?: string }> }>(
    ctx,
    "schema.describe",
    {},
    {},
  );
  let records = 0;
  const marked = markedRecords(ctx);
  for (const t of described.types ?? []) {
    const type = t.name ?? t.key;
    if (t.template !== "project" || !type) continue;
    const empty = await call<{ count: number }>(ctx, "records.counts", {
      type,
      filter: { field: "folder", op: "empty" },
    });
    if ((empty.count ?? 0) > 0) return true;
    records += (await call<{ count: number }>(ctx, "records.counts", { type })).count ?? 0;
  }
  const projects = (ctx.db.all("SELECT COUNT(*) AS n FROM projects_project") as Array<{ n: number }>)[0]?.n ?? 0;
  // a channel that is becoming a project has its record before its project, and is finished elsewhere (move-channels.ts)
  const halfMade = (
    ctx.db.all(
      "SELECT COUNT(DISTINCT recordId) AS n FROM projects_from_channel WHERE recordId IS NOT NULL AND recordId NOT IN (SELECT recordId FROM projects_project)",
    ) as Array<{ n: number }>
  )[0]?.n ?? 0;
  return records - marked.size - halfMade > projects;
}

/**
 * The boot sweep (and the slow repeat): every project record with no project behind it is adopted as a real project (a channel, roles, and a folder when it has none). Returns how many folders it made.
 */
export async function backfill(realCtx: ProjectsCtx): Promise<number> {
  // the sweep only tries again: whatever it calls, a folder that cannot follow its record is never reported for narrowing from here
  const ctx: ProjectsCtx = {
    ...realCtx,
    emit: ((name: string, ...rest: unknown[]) =>
      name === "project.folder_unfollowed"
        ? undefined
        : (realCtx.emit as (n: string, ...r: unknown[]) => unknown)(name, ...rest)) as ProjectsCtx["emit"],
  };
  await followRecords(ctx);
  await followProjects(ctx);
  await tieStrays(ctx);
  await joinSecondFolders(ctx);
  const described = await tolerant<{ types?: Array<{ name?: string; key?: string; template?: string }> }>(
    ctx,
    "schema.describe",
    {},
    {},
  );
  let made = 0;
  const marked = markedRecords(ctx);
  for (const t of described.types ?? []) {
    const type = t.name ?? t.key;
    if (t.template !== "project" || !type) continue;
    let cursor: string | undefined;
    do {
      const page = await call<{
        rows?: Array<{ id: string; fields?: Record<string, unknown>; data?: Record<string, unknown> }>;
        next?: string;
      }>(ctx, "records.query", { type, limit: 200, ...(cursor ? { cursor } : {}) });
      for (const row of page.rows ?? []) {
        // bounded slices: the sweep counts its work with the pumps' (lib/loop-budget.ts), then the event loop runs
        await loopYield(UNIT_MS);
        if (marked.has(row.id)) continue;
        const fields = row.fields ?? row.data ?? {};
        const had = fstr(fields["folder"]);
        try {
          if ((await adoptRecord(ctx, type, row.id)) && !had) made++;
        } catch (e) {
          // the record could not become a project (a person on it is gone, say): it still gets its folder, and the next sweep tries again
          ctx.log.warn("projects: a project record was not adopted", { recordId: row.id, error: codeOf(e) });
          if (codeOf(e) === "validation.bad_input") markUnadoptable(ctx, row.id, codeOf(e));
          try {
            if (await ensureFolder(ctx, type, row.id)) made++;
          } catch (e2) {
            ctx.log.warn("projects: a project folder was not made", { recordId: row.id, error: codeOf(e2) });
          }
        }
      }
      cursor = page.next;
    } while (cursor);
  }
  return made;
}

// ---- the files folder of any record -----------------------------------------------------------------------------------------------------------------------------------------------------
// Files that belong to a record (attached on its page, uploaded through a form that fills it, a signed document) live in one folder, whatever the record's type. A project's folder is its own
// (the `folder` field). Any other record gets Files > Projects > Record files > "<title> · <last 8 of its id>", made the first time something needs it and kept in projects_record_files, with
// the record's own grants mirrored onto it (syncAccess), so whoever may see the record sees its files. One resolver for every path that puts a file on a record.
const RECORD_FILES = "Record files";
const TAIL = 8;
/** Every file that was once named in a files field of a record. */
const NAMED_FILES_TABLE = "CREATE TABLE IF NOT EXISTS projects_named_files (file_id TEXT PRIMARY KEY)";
const RECORD_FILES_TABLE =
  "CREATE TABLE IF NOT EXISTS projects_record_files (record_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL)";

/** The type a record id belongs to, when the caller (an e-sign envelope, an upload) only has the id: the first type that has it. */
async function typeOfRecord(ctx: ProjectsCtx, recordId: string): Promise<string | undefined> {
  const types = await call<{ types?: Array<{ key: string }> }>(ctx, "schema.types.list", {});
  for (const t of types.types ?? []) if (await recordFields(ctx, t.key, recordId)) return t.key;
  return undefined;
}

export async function recordFilesFolder(
  ctx: ProjectsCtx,
  given: { type?: string; recordId: string; create?: boolean },
  by?: string,
): Promise<{ folderId: string | null }> {
  ensure(ctx.db);
  const type = given.type ?? (await typeOfRecord(ctx, given.recordId));
  const input = {
    type: type ?? "",
    recordId: given.recordId,
    ...(given.create !== undefined ? { create: given.create } : {}),
  };
  const fields = input.type === "" ? undefined : await recordFields(ctx, input.type, input.recordId);
  if (!fields) {
    const e = new Error("no such record") as Error & { code: string };
    e.code = "validation.not_found";
    throw e;
  }
  const own = (await folderOfRecord(ctx, input.recordId, fstr(fields["folder"]))) ?? madeFolder(ctx, input.recordId);
  if (own) return { folderId: own };
  if (input.create === false) return { folderId: null };
  const root = await projectsRoot(ctx);
  const found = await call<{ folders?: Array<{ folderId: string; name: string; parentId?: string }> }>(
    ctx,
    "files.folder.search",
    { q: RECORD_FILES, scope: "folders", limit: 20 },
  );
  const home =
    (found.folders ?? []).find((f) => f.name === RECORD_FILES && f.parentId === root)?.folderId ??
    (
      await call<{ folder: FolderOut }>(
        ctx,
        "files.folder.create",
        { parentId: root, name: RECORD_FILES, idempotencyKey: `record-files-home:${root}` },
        { idempotencyKey: `record-files-home:${root}` },
      )
    ).folder.folderId;
  const name = `${titleOf(fields)} · ${input.recordId.slice(-TAIL)}`;
  const key = `record-files:${input.recordId}`;
  const made = (
    await call<{ folder: FolderOut }>(
      ctx,
      "files.folder.create",
      { parentId: home, name, idempotencyKey: key },
      { idempotencyKey: key },
    )
  ).folder.folderId;
  keepMadeFolder(ctx, input.recordId, made);
  // the folder follows the record's access, so a deal set apart takes its files with it
  await followRecord(ctx, made, input.recordId);
  await syncAccess(ctx, input.type, input.recordId, made, by, fields);
  return { folderId: made };
}

/** Put a file that already exists into the record's folder (a move, never a copy), unless it is there already. Returns the folder's id. */
export async function fileIntoRecord(
  ctx: ProjectsCtx,
  input: { type?: string; recordId: string; fileId: string },
  by?: string,
): Promise<string> {
  const { folderId } = await recordFilesFolder(
    ctx,
    { ...(input.type ? { type: input.type } : {}), recordId: input.recordId },
    by,
  );
  const got = await call<{ file?: { folderId?: string } }>(ctx, "files.get", { fileId: input.fileId });
  if (got.file?.folderId !== folderId) await call(ctx, "files.move", { fileId: input.fileId, toFolderId: folderId });
  return folderId!;
}

/**
 * Runs as the host's own service (a consumer of project.folder_unfollowed). The folder is narrowed to the people added: the host needs no Manage for this one narrowing and it never widens. The log line names
 * the caller that was refused. The task says whether it was narrowed, and goes to the person who asked, else the record's owner, else the Space's admins.
 */
export async function onFolderUnfollowed(
  ctx: ProjectsCtx,
  payload: Record<string, unknown>,
  eventId = "",
): Promise<void> {
  const folderId = String(payload["folderId"] ?? "");
  const recordId = String(payload["recordId"] ?? "");
  const by = String(payload["by"] ?? "");
  if (!folderId || !recordId) return;
  // asked again before anything changes: a folder that follows its record by now (a retry or the sweep made it so) is left exactly as it is
  // (access.shares_of says what a folder follows, from the access store the follow writes; the Files tree's own parent is not that)
  const now = await tolerant<{ inherits?: string; audience?: string }>(
    ctx,
    "access.shares_of",
    { resource: { type: "folder", id: folderId } },
    {},
  );
  if (now.inherits === recordId) return;
  // the host's own service may attach any folder to its record: if that works the folder follows after all and nothing is narrowed; only a refusal of rights narrows it
  try {
    await call(ctx, "access.audience_set", { resource: { type: "folder", id: folderId }, follows: recordId });
    return;
  } catch (e) {
    // a Personal Space has no sharing (permission.needs_team): nothing to follow, nothing to narrow
    if (codeOf(e) === "permission.needs_team") return;
    if (!codeOf(e).startsWith("permission.")) {
      ctx.log.warn("projects: a folder that could not follow its record was left as it is (not a refusal of rights)", {
        folderId,
        recordId,
        refusedCaller: by,
      });
      return;
    }
  }
  // narrowing a folder that is already closed to the people added changes nobody's access: nothing to do, nothing to tell
  if (now.audience === "added") return;
  let narrowed = true;
  try {
    await call(ctx, "access.folder_narrow", { folderId });
  } catch {
    narrowed = false;
  }
  ctx.log.warn(
    narrowed
      ? "projects: a folder that could not follow its record was narrowed to the people added"
      : "projects: a folder that could not follow its record could not be narrowed",
    { folderId, recordId, refusedCaller: by, reason: String(payload["why"] ?? "") },
  );
  // never the caller that was refused (it lacks Manage and cannot act on this): the record's owner, else the Space's admins
  const who = await answersFor(ctx, recordId);
  await tolerant(
    ctx,
    "tasks.create",
    {
      title: narrowed
        ? "A files folder could not follow its record, so it was limited to the people added"
        : "A files folder could not follow its record and could not be limited: check who can open it",
      assigned: who,
      recordId,
      idempotencyKey: `fld-follow:${folderId}:${eventId || String(payload["why"] ?? "")}`,
    },
    {},
  );
}

/** Whom to ask about a record: its owner, else the Space's admins. */
export async function answersFor(ctx: ProjectsCtx, recordId: string): Promise<{ kind: "person" | "role"; id: string }> {
  const rec = (await tolerant<{ record?: { fields?: Record<string, unknown> } }>(ctx, "records.get", { recordId }, {}))
    .record;
  for (const k of ["owner", "ownerId", "assigned", "createdBy"]) {
    const v = rec?.fields?.[k];
    if (typeof v === "string" && v.startsWith("usr_")) return { kind: "person", id: v };
  }
  return { kind: "role", id: "rol_admin" };
}
