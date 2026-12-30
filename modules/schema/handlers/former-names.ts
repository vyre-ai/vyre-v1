// The names a field had, read from the schema change log. A rename moves the values of the records it reaches and leaves the older copies under the old name, so deleting the field later has to look there too.
import type { SchemaDeps } from "../projections.ts";

interface Op {
  op?: string;
  type?: string;
  field?: string;
  newKey?: string;
  def?: { key?: string; to?: string; inverse?: string; fields?: { type?: string; options?: { target?: unknown; inverse?: unknown } }[] };
}

type Tx = SchemaDeps["tx"];

/** What one op does to the names of `type`. A link starts a name as field.add does, at both ends, also the far end a new type brings with it. */
function onType(o: Op, type: string): Op[] {
  const start = (field: unknown): Op[] => (typeof field === "string" ? [{ op: "field.add", type, field }] : []);
  if (o.op === "relation.add") return [...(o.type === type ? start(o.field) : []), ...(o.def?.to === type ? start(o.def.inverse) : [])];
  if (o.type === type) return [o];
  if (o.op !== "type.create") return [];
  return (o.def?.fields ?? []).flatMap((f) => (f.type === "relation" && f.options?.target === type ? start(f.options.inverse) : []));
}

/** The changes of one type on one side of a moment, nearest first. */
function changesOf(tx: Tx, type: string, side: "<=" | ">=", at: number): { at: number; ops: Op[] }[] {
  const order = side === "<=" ? "DESC" : "ASC";
  return tx
    .all<{ at: number; ops: string }>(`SELECT at, ops FROM sc_changes WHERE at ${side} ? AND instr(ops, ?) > 0 ORDER BY at ${order}, rowid ${order}`, at, `"${type}"`)
    .map((c) => ({ at: c.at, ops: (JSON.parse(c.ops) as Op[]).flatMap((o) => onType(o, type)) }));
}

const added = (o: Op, name: string): boolean => o.op === "field.add" && (o.field ?? o.def?.key) === name;

/** What `field` was called before, up to the moment `at`, newest first, with when each name was given up. */
export function formerNames(tx: Tx, type: string, field: string, at: number): { name: string; at: number }[] {
  const out: { name: string; at: number }[] = [];
  let current = field;
  // deletes of the current name that a later restore undid: they end nothing
  let undone = 0;
  for (const change of changesOf(tx, type, "<=", at)) {
    // in the change that deleted it, only what came before the delete: what follows is about the next holder of the name
    const deleted = change.at === at ? change.ops.findIndex((o) => o.op === "field.drop" && o.field === field) : -1;
    for (const o of (deleted < 0 ? change.ops : change.ops.slice(0, deleted)).reverse()) {
      // the field starts here, or an earlier holder of the name ends
      if (o.op === "type.create" || added(o, current)) return out;
      if (o.field === current && o.op === "field.restore") undone++;
      if (o.field === current && o.op === "field.drop") {
        if (undone === 0) return out;
        undone--;
      }
      if (o.op !== "field.rename" || o.newKey !== current || !o.field) continue;
      out.push({ name: o.field, at: change.at });
      current = o.field;
      undone = 0;
    }
  }
  return out;
}

/** The first change from `at` on that brings `name` into use again, or undefined while nothing has. */
export function takenAgain(tx: Tx, type: string, name: string, at: number): number | undefined {
  return changesOf(tx, type, ">=", at).find((c) =>
    c.ops.some((o) => o.op === "type.create" || added(o, name) || (o.op === "field.rename" && o.newKey === name) || (o.op === "field.restore" && o.field === name)),
  )?.at;
}

/** The names a new field took from `since` on, each with when it last did: added, or given to another field by a rename. A restored field is the same field and is not named. */
export function remadeSince(tx: Tx, type: string, since: number): { field: string; at: number }[] {
  const out = new Map<string, number>();
  for (const c of changesOf(tx, type, ">=", since))
    for (const o of c.ops) {
      const name = o.op === "field.add" ? (o.field ?? o.def?.key) : o.op === "field.rename" ? o.newKey : undefined;
      if (name !== undefined) out.set(name, c.at);
    }
  return [...out].map(([field, at]) => ({ field, at }));
}

/** When the field that held `name` up to `at` took that name. 0 when the log does not say. */
export function takenAt(tx: Tx, type: string, name: string, at: number): number {
  return changesOf(tx, type, "<=", at - 1).find((c) => c.ops.some((o) => o.op === "type.create" || added(o, name) || (o.op === "field.rename" && o.newKey === name)))?.at ?? 0;
}

/** A rename does not reach a record in Trash, which keeps its value under the earlier name. Before the field is sealed that value moves to the name it has now, so it is sealed with the rest. `renamedFrom` is a rename made in this same change. */
export function carryBinned(tx: Tx, type: string, field: string, now: number, renamedFrom?: string): void {
  if (!tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", `rt_${type}`)) return;
  const earlier = renamedFrom === undefined ? formerNames(tx, type, field, now) : [{ name: renamedFrom, at: now }, ...formerNames(tx, type, renamedFrom, now)];
  const devices = tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sync_rows'");
  for (const old of earlier) {
    const rows = "deleted_at BETWEEN ? AND ? AND json_type(data, ?) IS NULL AND json_type(data, ?) IS NOT NULL";
    const which = [takenAt(tx, type, old.name, old.at), old.at, `$.${field}`, `$.${old.name}`];
    // the copy for devices first, while the rows can still be told apart: sealing writes the record again, and no later clean-up takes a record written since for an old one
    if (devices) tx.run(`UPDATE sync_rows SET fields = json_remove(fields, ?) WHERE entity = ? AND id IN (SELECT id FROM rt_${type} WHERE ${rows})`, `$.${old.name}`, type, ...which);
    tx.run(`UPDATE rt_${type} SET data = json_remove(json_set(data, ?, data -> ?), ?) WHERE ${rows}`, `$.${field}`, `$.${old.name}`, `$.${old.name}`, ...which);
  }
}
