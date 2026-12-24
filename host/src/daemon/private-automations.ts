// Personal automations made before they were private are filed under the Space, where every member could read their runs and rewrite them to work with the owner's access. Once, at start, each is moved
// into its owner's private place, and its runs into it. A new one is born there (host/src/gateway/resources.ts).
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";

interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
}

/** The access rows to write again: automations first, so a run is never moved into one that is still open. What still names somebody who is gone keeps naming them: left-automations.ts goes by it. */
export function privateAutomationRows(
  db: Db,
  resource: (id: string) => ResourceRow | undefined,
  gone: (person: string) => boolean = () => false,
): ResourceRow[] {
  const ownerFor = (row: ResourceRow, owner: string): string =>
    typeof row.owner_id === "string" && gone(row.owner_id) ? row.owner_id : owner;
  const out: ResourceRow[] = [];
  const owners = new Map<string, string>();
  for (const a of db.all("SELECT id, owner_id FROM automations_defs WHERE kind = 'personal'") as Array<{
    id: string;
    owner_id: string;
  }>) {
    const row = resource(a.id);
    if (!row) continue;
    owners.set(a.id, a.owner_id);
    if (row.parent_id !== null) out.push({ ...row, parent_id: null, owner_id: ownerFor(row, a.owner_id) });
  }
  for (const r of db.all(
    "SELECT id, json_extract(subject, '$.id') AS automation FROM runs_items WHERE json_extract(subject, '$.type') = 'automation'",
  ) as Array<{ id: string; automation: string }>) {
    const row = resource(r.id),
      owner = owners.get(r.automation);
    if (row && owner !== undefined && row.parent_id !== r.automation)
      out.push({ ...row, parent_id: r.automation, owner_id: ownerFor(row, owner) });
  }
  return out;
}
