// Projects that got two folders (see making.ts) are put right at the start: the page names the project's own folder again, and what lies in the second one moves there. Nothing is deleted.
// The second folder is known by its row in projects_record_files, which names another folder than the project does. The row is set right last, so what could not move is tried again at the next start.
import { UNIT_MS, loopYield } from "../../../lib/loop-budget.ts";
import type { ProjectsCtx } from "../projections.ts";
import { call, codeOf, tolerant } from "../projections.ts";

const MAX_CLASH = 200;
type Two = { recordId: string; type: string; own: string; second: string };

/** "Plan.pdf" becomes "Plan 2.pdf". */
function numbered(name: string, n: number, file: boolean): string {
  if (n === 1) return name;
  const dot = file ? name.lastIndexOf(".") : -1;
  return dot > 0 ? `${name.slice(0, dot)} ${n}${name.slice(dot)}` : `${name} ${n}`;
}

/** Try the name, then the name with a number, until one is free. */
async function withFreeName(name: string, file: boolean, move: (name: string, first: boolean) => Promise<unknown>): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      await move(numbered(name, n, file), n === 1);
      return;
    } catch (e) {
      if (codeOf(e) !== "validation.duplicate" || n >= MAX_CLASH) throw e;
    }
  }
}

async function moveFolder(ctx: ProjectsCtx, folderId: string, name: string, toParentId: string): Promise<void> {
  await withFreeName(name, false, async (free, first) => {
    if (!first) await call(ctx, "files.folder.rename", { folderId, name: free });
    await call(ctx, "files.folder.move", { folderId, toParentId });
  });
}

type Item = { id: string; name: string };
/** Asked of Files directly: files.list leaves out, without a word, what the server may not open, and that is every file in a closed project. */
const liesIn = (ctx: ProjectsCtx, folderId: string) =>
  call<{ files: Item[]; folders: Item[]; above: string[] }>(ctx, "host.hook.call.files.lies_in", { input: { folderId } });

type Subject = { kind: string; id: string };
type Grant = { subject: Subject; level: string; conditions?: { expiresAt?: number; narrower?: unknown } };
const folderOf = (id: string) => ({ type: "folder", id });
async function grantsOn(ctx: ProjectsCtx, resource: { type: string; id: string }): Promise<Grant[]> {
  const { grants, next } = await call<{ grants: Grant[]; next?: string }>(ctx, "access.grants.list", { resource, limit: 500 });
  if (next) throw new Error("too many shares to compare");
  return grants.filter((g) => g.conditions?.expiresAt === undefined || g.conditions.expiresAt > ctx.now());
}
const mayOpen = async (ctx: ProjectsCtx, principal: Subject, level: string, resource: { type: string; id: string }): Promise<boolean> =>
  (await call<{ decision?: { effect?: string } }>(ctx, "access.check", { principal, action: { level }, resource })).decision?.effect === "allow";

/** Does a web page, a connected cloud folder or a code repository use one of the two folders, or one above them? No share shows this: the page serves every file in its folder, the connection and the repository send it out, and a repository counts a file moved away as deleted. */
async function usedOutside(ctx: ProjectsCtx, t: Two): Promise<boolean> {
  const above = [...(await liesIn(ctx, t.own)).above, ...(await liesIn(ctx, t.second)).above];
  const input = { folderIds: [...new Set([t.own, t.second, ...above])] };
  for (const by of ["sites", "mounts", "git"])
    if ((await call<{ uses: boolean }>(ctx, `host.hook.call.${by}.uses_folders`, { input })).uses !== false) return true;
  return false;
}

/** Would the files, once moved, be closed to somebody the second folder is shared with, or open to somebody it keeps out? */
async function changesReach(ctx: ProjectsCtx, t: Two): Promise<boolean> {
  const there = [...(await grantsOn(ctx, folderOf(t.own))), ...(await grantsOn(ctx, { type: "record", id: t.recordId }))].filter((g) => !g.conditions?.narrower);
  for (const g of await grantsOn(ctx, folderOf(t.second))) {
    if (g.conditions?.narrower) return true;
    const keeps =
      g.subject.kind === "person"
        ? await mayOpen(ctx, g.subject, g.level, folderOf(t.own))
        : there.some((o) => o.subject.kind === g.subject.kind && o.subject.id === g.subject.id && o.level === g.level);
    if (!keeps) return true;
  }
  return false;
}

/** Is the project's own folder shared with somebody who is not in the project and cannot open its page? Files put there would open to them. A link, a group or a role counts when the page does not have it too. */
async function openToOthers(ctx: ProjectsCtx, t: Two): Promise<boolean> {
  const page = { type: "record", id: t.recordId };
  const known = new Set((await grantsOn(ctx, page)).map((g) => g.subject.id));
  for (const m of ctx.db.all(`SELECT m."principal" FROM projects_member m JOIN projects_project p ON p."projectId" = m."projectId" WHERE p."recordId" = ?`, t.recordId) as { principal: string }[])
    known.add(m.principal);
  for (const { subject: s } of await grantsOn(ctx, folderOf(t.own))) {
    if (known.has(s.id)) continue;
    if (s.kind !== "person") return true;
    if (!(await mayOpen(ctx, s, "view", page))) return true;
  }
  return false;
}

/** Why the two folders have to stay as they are, or nothing when the files can move. */
async function whyNot(ctx: ProjectsCtx, t: Two, audience: string | undefined): Promise<string | undefined> {
  if (await openToOthers(ctx, t)) return "its own is shared with somebody who cannot open the project";
  if (await usedOutside(ctx, t)) return "a web page or a connected cloud folder or a code repository uses one of them, or a folder above";
  // a folder somebody closed moves whole, with its own shares
  if (audience !== "added" && (await changesReach(ctx, t))) return "the second is shared in another way than its own";
  return undefined;
}

async function putRight(ctx: ProjectsCtx, t: Two): Promise<void> {
  const second = folderOf(t.second);
  let name: string | undefined;
  try {
    const { folder } = await call<{ folder: { name: string; deletedAt?: number } }>(ctx, "files.folder.get", { folderId: t.second });
    // in the Trash it stays there
    if (folder.deletedAt === undefined) name = folder.name;
  } catch (e) {
    if (codeOf(e) !== "validation.not_found") throw e;
  }
  // gone or in the Trash: nothing moves, so there is nothing to ask
  const audience = name === undefined ? undefined : (await call<{ audience?: string }>(ctx, "access.shares_of", { resource: second })).audience;
  const why = name === undefined ? undefined : await whyNot(ctx, t, audience);
  if (why !== undefined) {
    ctx.log.warn(`projects: a project keeps its two folders, because ${why}`, { recordId: t.recordId, folderId: t.second });
    return;
  }
  const { record } = await call<{ record: { fields: Record<string, unknown> } }>(ctx, "records.get", { type: t.type, recordId: t.recordId });
  if (record.fields["folder"] === t.second)
    await call(ctx, "records.update", { type: t.type, recordId: t.recordId, patch: { folder: t.own }, quiet: true });
  if (name !== undefined) {
    // The second folder hangs under the page and not under the project's own folder, so the people of a closed project cannot open it: its files go over one by one.
    // A folder somebody closed keeps its files, and moves as it is: outside it more people could read them.
    if (audience !== "added") {
      const { files, folders } = await liesIn(ctx, t.second);
      for (const f of files) {
        await loopYield(UNIT_MS);
        await withFreeName(f.name, true, (free, first) =>
          call(ctx, "files.move", { fileId: f.id, toFolderId: t.own, ...(first ? {} : { name: free }) }));
      }
      for (const f of folders) await moveFolder(ctx, f.id, f.name, t.own);
      const left = await liesIn(ctx, t.second);
      if (left.files.length + left.folders.length > 0) throw new Error("something came into the second folder meanwhile");
      for (const source of [`projfolder:${t.recordId}`, `projfolder-maker:${t.recordId}`])
        await tolerant(ctx, "access.unshare", { resource: second, source }, {});
    }
    await moveFolder(ctx, t.second, name, t.own);
  }
  ctx.db.run("UPDATE projects_record_files SET folder_id = ? WHERE record_id = ? AND folder_id = ?", t.own, t.recordId, t.second);
}

/** Runs after followRecords, which makes the table it reads. */
export async function joinSecondFolders(ctx: ProjectsCtx): Promise<void> {
  const two = ctx.db.all(
    `SELECT p."recordId" AS recordId, p."type" AS type, p."folderId" AS own, r.folder_id AS second
       FROM projects_project p JOIN projects_record_files r ON r.record_id = p."recordId"
      WHERE p."folderId" IS NOT NULL AND r.folder_id <> p."folderId"
        AND NOT EXISTS (SELECT 1 FROM projects_project o WHERE o."folderId" = r.folder_id)`,
  ) as Two[];
  for (const t of two) {
    await loopYield(UNIT_MS);
    try {
      await putRight(ctx, t);
    } catch (e) {
      ctx.log.warn("projects: a project with two folders was not put right; the next start tries again", { recordId: t.recordId, folderId: t.second, error: codeOf(e) });
    }
  }
}
