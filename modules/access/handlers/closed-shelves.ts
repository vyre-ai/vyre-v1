// A file on a shared shelf hangs under the shelf, no longer under its project, so closing the project would not reach it. These are the things on a shelf that belong to a closed project or deal.
import type { AccessStore, ResourceRec } from "../projections.ts";

/** Cut off from what is above it (Only people added, Only me), or a private place of its own. */
const closed = (r: ResourceRec): boolean =>
  r.type !== "space" && (r.parentId === null || r.row?.["audience"] === "added" || r.row?.["audience"] === "me");

/** The resource and everything above it, nearest first. */
function upward(store: AccessStore, id: string | null): ResourceRec[] {
  const out: ResourceRec[] = [];
  for (let at = id === null ? undefined : store.resources.get(id); at && out.length < 64 && !out.includes(at); )
    out.push(at), (at = at.parentId === null ? undefined : store.resources.get(at.parentId));
  return out;
}

/** Is this, or anything above it, closed to the Space? */
export const isClosed = (store: AccessStore, id: string): boolean => upward(store, id).some(closed);

/** The keys (`type:id`) of what lies on a shelf and belongs to a closed record. The same rule as for moving something out of one (host/src/gateway/closed-moves.ts). */
export function closedOnShelves(store: AccessStore, placement: ReadonlyMap<string, string>, prev: ReadonlyMap<string, string | null>): string[] {
  const out: string[] = [];
  for (const [key, shelf] of placement) {
    // moved elsewhere since it was put there: it hangs under its new folder, not under the shelf
    if (store.resources.get(key.slice(key.indexOf(":") + 1))?.parentId !== shelf) continue;
    const way = upward(store, prev.get(key) ?? null);
    const i = way.findIndex((r, n) => r.type === "folder" && way[n + 1]?.type === "record");
    // closed anywhere on the way up: the project, its folder, or only a folder inside it
    if (i >= 0 && way.some(closed) && !upward(store, shelf).includes(way[i]!)) out.push(key);
  }
  return out;
}
