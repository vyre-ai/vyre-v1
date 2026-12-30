// A purge empties every log entry that holds a deleted value. "Undo this run" reads a run's record changes from those entries (modules/runs/handlers/undo.ts), so before one is emptied it is
// written again without the deleted fields, under the same writer and run. `of` names the entry it stands in for.
import type { NewEvent, StoredEvent } from "../../../kernel/src/log/index.ts";

const without = (v: unknown, fields: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(v && typeof v === "object" ? (v as Record<string, unknown>) : {}).filter(([f]) => !fields.includes(f)),
  );

const CHANGES = new Set(["record.created", "record.updated", "record.deleted", "record.redacted"]);

/** The copy to append before `e` is emptied, or null when no run wrote it. */
export function redactedChange(e: StoredEvent, p: Record<string, unknown>, fields: readonly string[]): NewEvent | null {
  if (e.run_id === undefined || !CHANGES.has(e.type) || typeof p["recordId"] !== "string") return null;
  const of = typeof p["of"] === "number" ? p["of"] : e.seq;
  return {
    // the same id when a stopped purge is run again, so the copy is written once
    id: `evt_red_${e.seq}`,
    type: "record.redacted",
    sv: 1,
    trace_id: e.trace_id,
    actor: e.actor,
    ...(e.on_behalf !== undefined ? { on_behalf: e.on_behalf } : {}),
    ...(e.run_id !== undefined ? { run_id: e.run_id } : {}),
    vis: e.vis,
    ...(e.label !== undefined ? { label: e.label } : {}),
    ...(e.entity !== undefined ? { entity: e.entity } : {}),
    ...(e.entity_id !== undefined ? { entity_id: e.entity_id } : {}),
    payload: { ...p, fields: without(p["fields"], fields), prev: without(p["prev"], fields), of, at: typeof p["at"] === "number" ? p["at"] : e.at },
  };
}
