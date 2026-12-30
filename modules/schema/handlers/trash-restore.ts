// Putting the values of a Trash entry back into their records. A record in the Trash takes its value too. What cannot go back stays in Trash until the 30 days end: the entry is the only copy of it.
import { nowOf, type SchemaDeps } from "../projections.ts";

export interface TrashValues {
  kind: "drop" | "retype" | "kept";
  def: unknown;
  values: Record<string, unknown>;
}

const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const has = (deps: SchemaDeps, table: string): boolean => deps.tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", table) !== undefined;

/** A record as the store keeps it, live or in Trash. `filled` when it shows a value under the field. */
function rowOf(deps: SchemaDeps, type: string, field: string, id: string): { binned: boolean; filled: boolean } | undefined {
  const r = deps.tx.get<{ deleted_at: number | null; t: string | null }>(`SELECT deleted_at, json_type(data, ?) AS t FROM rt_${type} WHERE id = ?`, `$.${field}`, id);
  return r && { binned: r.deleted_at !== null, filled: r.t !== null && r.t !== "null" };
}

/** The store refuses a write to a record in Trash, so its value is written where the drop took it from. The record counts as changed now: an older entry in Trash that runs out later must leave this value alone. */
function writeBinned(deps: SchemaDeps, type: string, field: string, id: string, value: unknown): void {
  deps.tx.run(`UPDATE rt_${type} SET data = json_set(data, ?, json(?)), updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL`, `$.${field}`, JSON.stringify(value), nowOf(deps), id);
  tellSync(deps, type, field, id, value);
}

/** The devices' copy of the record takes the value through the history, so it has its time and author and is there again after a rebuild. They hear of it when the record comes back. A sealed copy is left as it is. */
function tellSync(deps: SchemaDeps, type: string, field: string, id: string, value: unknown): void {
  if (!deps.host || !has(deps, "sync_rows")) return;
  const copy = deps.tx.get<{ vis: string; label: number; enc: number }>("SELECT vis, label, enc FROM sync_rows WHERE entity = ? AND id = ?", type, id);
  if (!copy || copy.enc > 0) return;
  deps.host.append({
    type: "sync.row",
    sv: 1,
    trace_id: "5ea1".repeat(8),
    actor: "svc_records",
    vis: copy.vis as "space",
    label: copy.label as 0,
    entity: type,
    entity_id: id,
    payload: { type, entity: type, id, op: "patch", binned: true, fields: { [field]: value } },
  });
}

/** Puts each value back and answers those that could not go. A record deleted for good takes its value with it. `emptyOnly` leaves what was written since. */
export async function putBack(deps: SchemaDeps, type: string, field: string, values: Record<string, unknown>, emptyOnly: boolean): Promise<Record<string, unknown>> {
  if (!NAME.test(type) || !NAME.test(field) || !has(deps, `rt_${type}`)) return values;
  const left: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(values)) {
    const row = rowOf(deps, type, field, id);
    if (!row || (emptyOnly && row.filled)) continue;
    try {
      if (row.binned) writeBinned(deps, type, field, id, value);
      else {
        const r = await deps.store.get(type, id);
        // it changed place while we were reading: kept for another try
        if (!r) left[id] = value;
        else await deps.store.update(type, id, { [field]: value as never }, r.version);
      }
    } catch {
      left[id] = value; // a value the type no longer takes, or a record that changed just now
    }
  }
  return left;
}

/** The entry goes when every value is back, and holds only the rest otherwise. Answers how many stay. */
export function keepRest(deps: SchemaDeps, id: number, payload: TrashValues, left: Record<string, unknown>): number {
  const n = Object.keys(left).length;
  if (n === 0) deps.tx.run("DELETE FROM sc_trash WHERE id = ?", id);
  else deps.tx.run("UPDATE sc_trash SET restored_at = NULL, rows = ?, payload = ? WHERE id = ?", n, JSON.stringify({ ...payload, kind: "kept", values: left }), id);
  return n;
}

/** An earlier version kept the entry of a field that was brought back, values and all. What a record shows again goes; the rest waits out its 30 days like any other. */
export function tidyRestored(deps: SchemaDeps): boolean {
  const rows = deps.tx.all<{ id: number; type: string; field: string | null; payload: string }>("SELECT id, type, field, payload FROM sc_trash WHERE restored_at IS NOT NULL");
  for (const { id, type, field, payload: text } of rows) {
    const payload = JSON.parse(text) as TrashValues;
    const readable = field !== null && NAME.test(type) && NAME.test(field) && has(deps, `rt_${type}`);
    const left = Object.fromEntries(
      Object.entries(payload.values ?? {}).filter(([record]) => {
        if (!readable) return true;
        const r = rowOf(deps, type, field, record);
        return r !== undefined && !r.filled;
      }),
    );
    keepRest(deps, id, payload, left);
  }
  return rows.length > 0;
}
