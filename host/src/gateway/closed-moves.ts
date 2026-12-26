// Moving never opens a closed project or deal. Its folder hangs under its record, and that tie is what keeps it closed: a move put the folder under the new place instead, and everybody could read it.
// So the folder of a project or a deal is not moved, and what lies inside a closed one is not moved out. Whoever moves something asks `staysPut` BEFORE it writes (ctx.staysPut: Files, and the shelves
// of the access module), because a module's rows are saved as it goes and a later refusal would leave the thing moved. `moveRefused` asks again where every move is written down (invoke.ts bornObjects): a net for a mover that forgot. The host's own services file things about and are not refused: for them the folder keeps its tie (resources.ts).
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { isHostOwnService } from "../../../lib/trust.ts";
import { pointer } from "../routes/resource.ts";

type Find = (id: string) => ResourceRow | undefined;
type Told = { type: string; payload: unknown };

const FILE_MOVES: ReadonlyMap<string, { id: string; to: string }> = new Map([
  ["file.moved", { id: "/fileId", to: "/toFolderId" }],
  ["file.restored", { id: "/fileId", to: "/movedTo" }],
  ["folder.moved", { id: "/folderId", to: "/toParentId" }],
  // put on a shared shelf (folders.place)
  ["item.moved", { id: "/resource/id", to: "/toFolderId" }],
]);

/** The thing and everything above it, nearest first. One that was cut off (Only people added) still knows where it hung. */
function upward(find: Find, id: string): ResourceRow[] {
  const out: ResourceRow[] = [];
  for (let at = find(id); at !== undefined && out.length < 64 && !out.includes(at); ) {
    out.push(at);
    const up = at.parent_id ?? at.home;
    at = up === undefined || up === null ? undefined : find(up);
  }
  return out;
}

const cut = (r: ResourceRow): boolean => r.parent_id === null && r.type !== "space";

/** The nearest folder on the way up that belongs to a record (a project, a deal), and whether that record or the folder itself is open to fewer than the Space, or only a folder inside it is. */
function recordFolder(way: readonly ResourceRow[]): { id: string; closed: boolean; inner: boolean } | null {
  const i = way.findIndex((r, n) => r.type === "folder" && way[n + 1]?.type === "record");
  if (i < 0) return null;
  return { id: way[i]!.id, closed: way.slice(i).some(cut), inner: way.slice(0, i).some(cut) };
}

/** The highest mark (Restricted, Confidential) on a place or anything above it. */
export const markOf = (find: Find, id: string): number => Math.max(0, ...upward(find, id).map((r) => r.label));

/** Is this the folder of a project or a deal itself? */
export const isRecordFolder = (find: Find, id: string): boolean => recordFolder(upward(find, id))?.id === id;

/** Why this may not leave for the folder `to`, in words for the person; null when it may. `lies`: the folder it lies in for Files; access has a file on a shared shelf under the shelf, and it still belongs to its project. */
export function staysPut(find: Find, id: string, to: string, principal: { kind: string; id: string }, lies?: string): string | null {
  if (isHostOwnService(principal)) return null;
  const way = upward(find, id);
  const own = recordFolder(way);
  const from = own ?? (lies === undefined ? null : recordFolder(upward(find, lies)));
  if (from === null) return null;
  if (from.id === id) return "This folder belongs to a project or a deal, so it stays where it is.";
  if (upward(find, to).some((r) => r.id === from.id)) return null;
  if (from.closed)
    return "This belongs to a closed project or deal, so it stays in that folder. Moving it out could show it to more people.";
  // a closed folder inside an open project stays closed wherever it goes, what is in it does not
  if (from.inner && !(own !== null && way[0]?.type === "folder" && cut(way[0])))
    return "This is in a closed folder of a project or a deal, so it stays in that project. Moving it out could show it to more people.";
  return null;
}

/** Why these events may not be written, in words for the person; null when they may. */
export function moveRefused(events: readonly Told[], find: Find, principal: { kind: string; id: string }): string | null {
  for (const ev of events) {
    const move = FILE_MOVES.get(ev.type);
    const id = move && pointer(ev.payload, move.id);
    const to = move && pointer(ev.payload, move.to);
    if (typeof id !== "string" || typeof to !== "string") continue;
    const why = staysPut(find, id, to, principal);
    if (why !== null) return why;
  }
  return null;
}
