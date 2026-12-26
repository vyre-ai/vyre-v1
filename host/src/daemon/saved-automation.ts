// What the door asks about a saved automation before an agent starts it with words of its own: its steps, and whether anybody but this person may open it (gateway/automation-words.ts).
import type { SavedAutomation } from "../gateway/automation-words.ts";

export function savedAutomation(db: { all(sql: string, ...args: unknown[]): unknown[] }, id: string, everyone: () => string[], mayOpen: (person: string) => boolean): SavedAutomation | undefined {
  const row = db.all('SELECT "kind", "owner_id", "followers", "definition" FROM automations_defs WHERE "id" = ? AND "deleted_at" IS NULL', id)[0] as
    | { kind: string; owner_id: string; followers: string; definition: string }
    | undefined;
  if (row === undefined) return undefined;
  const { nodes } = JSON.parse(row.definition) as { nodes?: unknown };
  return {
    nodes: nodes ?? [],
    // a follower gets the news of its runs
    onlyFor: (person) => row.kind === "personal" && row.owner_id === person && (JSON.parse(row.followers) as string[]).every((f) => f === person) && everyone().every((p) => p === person || !mayOpen(p)),
  };
}

/** Whom a saved automation belongs to now, for the door (AccessSnapshot.automationOwnerOf). */
export const automationOwnerOf = (db: { all(sql: string, ...args: unknown[]): unknown[] }, id: string): string | undefined =>
  (db.all('SELECT "owner_id" FROM automations_defs WHERE "id" = ? AND "deleted_at" IS NULL', id)[0] as { owner_id: string } | undefined)?.owner_id;
