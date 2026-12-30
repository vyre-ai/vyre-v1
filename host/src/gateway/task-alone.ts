// A task a person makes that is filed nowhere, came from no chat and has no agent to live under is for the people on it (lead, 30 Dec 2026, ticket 765): it lies under nothing, its maker owns it and each
// slot gets a grant (task-named.ts). The tasks under it lie under it. So does the card a goal in no project puts up, so only who the goal asks reads it. Filed into a project it opens to that project.
import type { HostDb } from "../daemon/sqlite.ts";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { taskHome, type TaskPlaces } from "./task-home.ts";

/** Set when the task is somebody's own if it is filed nowhere: a person made it (the maker), or it is a goal's card (no maker when the server made it). */
export function madeOwnOf(db: Pick<HostDb, "all">, taskId: string): { maker: string | null } | null {
  const has = (table: string): boolean => db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;
  if (!has("tasks_core") || !has("tasks_meta")) return null;
  const t = db.all(`SELECT c.created_by AS by, json_extract(m.working_notes, '$."goal.id"') AS goal FROM tasks_core c JOIN tasks_meta m ON m.id = c.id WHERE c.id = ?`, taskId)[0] as
    | { by: string | null; goal: string | null }
    | undefined;
  const maker = t?.by?.startsWith("usr_") ? t.by : null;
  if (maker !== null) return { maker };
  return t?.goal && has("goals_goal") && db.all("SELECT 1 FROM goals_goal WHERE id = ?", t.goal).length > 0 ? { maker: null } : null;
}

/** Where a task that is for its own people lies: under nothing, or under the task above it when that one is closed the same way. Null for every other task. */
export function aloneHome(places: TaskPlaces, find: (id: string) => ResourceRow | undefined, taskId: string, seen: Set<string> = new Set()): { parent: string | null; owner: string | null } | null {
  if (seen.has(taskId) || seen.size >= 64) return null;
  seen.add(taskId);
  if ((places.askedOf?.(taskId) ?? places.jobOf?.(taskId) ?? null) !== null || places.askingOf?.(taskId)) return null;
  if (taskHome(places, find, taskId) !== null) return null;
  const own = places.madeOwn?.(taskId) ?? null;
  const above = places.parentOf(taskId);
  if (above !== null && aloneHome(places, find, above, seen) !== null) return { parent: above, owner: own?.maker ?? null };
  return own === null ? null : { parent: null, owner: own.maker };
}
