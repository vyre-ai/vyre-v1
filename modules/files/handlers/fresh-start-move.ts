// A fresh start of a Space's agents, the files half of the move: what people kept in an agent's folder goes, folder and all, into one folder per person. No file is copied and every id stays.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { homesOf, treeOf } from "./fresh-start.ts";
import type { FreshAgent } from "./fresh-start.ts";
import { ensureReady, fileToTrash, freeName, insertFolder, mustFolder, nameTaken, nid } from "./tree.ts";

type Row = Record<string, unknown>;
export interface FreshMove {
  agentId: string;
  folderId: string;
  into: string;
}

const ownKey = (ownerId: string): string => `fresh:${ownerId}`;

/** Which folders move and where to, the person's folder made if it is not there. A folder nobody kept anything in is not in the list: it goes with its agent. */
export function freshStartPlan(ctx: Ctx, i: { agents: FreshAgent[] }): { moves: FreshMove[] } {
  ensureReady(ctx);
  const moves: FreshMove[] = [];
  const people = ctx.db.all("SELECT * FROM files_folder WHERE root_key = 'people'")[0] as Row;
  for (const a of i.agents)
    for (const home of homesOf(ctx, a)) {
      const id = String(home["id"]);
      if (!treeOf(ctx, id).some((f) => !f.goes)) continue;
      // an older folder of an agent carries no mark: it gets one, so a move that was cut short finds it again
      ctx.db.run("UPDATE files_folder SET system_key = ? WHERE id = ? AND system_key IS NULL", `agent:${a.agentId}`, id);
      moves.push({ agentId: a.agentId, folderId: id, into: personFolder(ctx, people, a) });
    }
  return { moves };
}

function personFolder(ctx: Ctx, people: Row, a: FreshAgent): string {
  const have = ctx.db.all("SELECT id FROM files_folder WHERE system_key = ? AND deleted_at IS NULL", ownKey(a.ownerId))[0] as Row | undefined;
  if (have) return String(have["id"]);
  const parentId = String(people["id"]);
  const name = freeName(`${a.ownerName}'s files from agents`, (n) => nameTaken(ctx, parentId, n));
  const id = nid(ctx, "fld");
  insertFolder(ctx, {
    id,
    parentId,
    name,
    path: `${String(people["path"])}/${name}`,
    scope: "space",
    owner: a.ownerId,
    label: Number(people["label"]) || 0,
    git: 0,
    review: 0,
    rootKey: null,
    systemKey: ownKey(a.ownerId),
  });
  ctx.emit("folder.created", `folder/${id}`, { folderId: id, parentId, name });
  return id;
}

/** Access is settled before this runs. The last thing written is that the folder is no longer the agent's, so a move cut short is done again. */
export function freshStartMove(ctx: Ctx, i: FreshMove & { inProject: boolean }): { moved: boolean } {
  ensureReady(ctx);
  const home = mustFolder(ctx, i.folderId) as Row;
  if (home["system_key"] !== `agent:${i.agentId}`) return { moved: false };
  const now = ctx.now();
  for (const f of treeOf(ctx, i.folderId)) if (f.goes && !f.trashed) fileToTrash(ctx, f.id, f.folderId);
  const into = mustFolder(ctx, i.into) as Row;
  const name = freeName(String(home["name"]), (n) => nameTaken(ctx, i.into, n));
  place(ctx, i.folderId, `${String(into["path"])}/${name}`, String(into["scope"]), now);
  ctx.db.run("UPDATE files_folder SET parent_id = ?, name = ?, system_key = NULL WHERE id = ?", i.into, name, i.folderId);
  // the folder of a project's helper stays open to who may open the project: told that it moved, access would file it under its new place
  if (!i.inProject)
    ctx.emit("folder.moved", `folder/${i.folderId}`, {
      folderId: i.folderId,
      toParentId: i.into,
      ...(typeof home["parent_id"] === "string" ? { fromParentId: home["parent_id"] } : {}),
    });
  return { moved: true };
}

/** Writes the new path on the folder and all below it, by what lies in what: a folder in Trash can carry the same path as this one. */
function place(ctx: Ctx, id: string, path: string, scope: string, now: number): void {
  ctx.db.run("UPDATE files_folder SET path = ?, scope = ?, updated_at = ? WHERE id = ?", path, scope, now, id);
  for (const c of ctx.db.all("SELECT id, name FROM files_folder WHERE parent_id = ?", id) as Row[])
    place(ctx, String(c["id"]), `${path}/${String(c["name"])}`, scope, now);
}
