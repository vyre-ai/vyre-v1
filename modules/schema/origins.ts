// Which table and which column this really is: the change that put it under its key. Two columns can look the same in every way, so a key and a definition do not tell them apart; this does.
// Only what puts something under a key counts (made, renamed to it, brought back). A new title or another kind is the same column.
import type { Tx } from "../../kernel/src/store/projection.ts";
import type { TypeDefT } from "./projections.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);

/** The change that made the table, and for each column the change that put it there. What came with the product, or with the table itself, has none of its own. */
export interface Origins {
  table?: string;
  fields: Record<string, string>;
}

/** The origins of every type in the change log. A type the log never named has no entry. */
export function originsOf(tx: Tx, defs: Map<string, TypeDefT>): Map<string, Origins> {
  const out = new Map<string, Origins>();
  const put = (type: unknown, field: unknown, change: string): void => {
    if (typeof type !== "string" || typeof field !== "string") return;
    const o = out.get(type) ?? { fields: {} };
    o.fields[field] = change;
    out.set(type, o);
  };
  for (const r of tx.all<{ change_id: string; ops: string }>("SELECT change_id, ops FROM sc_changes ORDER BY rowid"))
    for (const op of list(JSON.parse(r.ops))) {
      const def = obj(op["def"]);
      switch (op["op"]) {
        case "type.create":
          out.set(String(op["type"]), { table: r.change_id, fields: {} });
          // a relation the table was made with also made the column at its other end, under a name the log does not always hold
          for (const f of list(def["fields"]))
            for (const far of defs.get(String(obj(f["options"])["target"]))?.fields ?? [])
              if (far.options?.["target"] === op["type"] && far.options?.["inverse"] === f["key"]) put(obj(f["options"])["target"], far.key, r.change_id);
          break;
        case "field.add":
        case "field.restore":
          put(op["type"], op["field"] ?? def["key"], r.change_id);
          break;
        case "field.rename":
          put(op["type"], op["newKey"], r.change_id);
          break;
        case "relation.add":
          put(op["type"], op["field"], r.change_id);
          put(def["to"], def["inverse"], r.change_id);
          break;
      }
    }
  return out;
}
