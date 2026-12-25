// The tables a held change is about, as they stand: a column that got another name or another kind while the question waited is not the column the person read about.
// A copy that looks the same is not it either, so what counts is which change put the table or the column under its key (modules/schema/origins.ts).
// Only what the change touches is looked at, so a yes to one question does not close another about a different column of the same table.
import type { GateCtx } from "./projections.ts";
import type { Emptied } from "../../lib/table-words.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown): string[] => (typeof v === "string" && v !== "" ? [v] : []);

/** What must still be the same at Approve, or null when the tables can not be read. A table or column that is not there is a fact too: a new one may have been made meanwhile. */
export async function tablesAsTheyStand(ctx: GateCtx, input: unknown): Promise<unknown[] | null> {
  let types: Map<unknown, Obj>;
  try {
    const found = obj(await ctx.call?.("schema.describe", { origins: true }))["types"];
    if (!Array.isArray(found)) return null;
    // without its origin a copy can not be told from the real one: that is not a look
    if (list(found).some((t) => typeof t["origins"] !== "object" || t["origins"] === null)) return null;
    types = new Map(list(found).map((t) => [t["key"], t]));
  } catch {
    return null; // the press then says Vyre can not check it, and does nothing
  }
  return list(obj(input)["ops"]).map((op) => {
    const def = obj(op["def"]);
    const all = op["op"] === "type.drop";
    const named = [...text(op["field"]), ...text(op["newKey"]), ...text(def["key"])];
    const tables = [...text(op["type"]), ...text(def["to"])].map((key) => {
      const t = types.get(key);
      if (!t) return [key, null];
      const { fields, version: _version, origins, ...own } = t;
      const columns = list(fields);
      const from = obj(obj(origins)["fields"]);
      const reorder = op["op"] === "field.reorder";
      return [
        key,
        all || op["op"] === "type.update" ? own : [t["title"] ?? null, t["plural"] ?? null, t["label"] ?? null],
        all ? columns : reorder ? columns.map((c) => c["key"]) : named.map((k) => columns.find((c) => c["key"] === k) ?? null),
        obj(origins)["table"] ?? null,
        all || reorder ? from : named.map((k) => from[k] ?? null),
      ];
    });
    return tables;
  });
}

/** How many values each change of kind in the call empties, from the table's own preview; null when it can not be read. A change the preview could not plan has no entry. */
export async function emptiedBy(ctx: GateCtx, input: unknown): Promise<Emptied | null> {
  const ops = list(obj(input)["ops"]);
  // sealing moves the values into the Vault and empties none
  const kinds = ops.filter((op) => op["op"] === "field.retype" && op["toType"] !== "sealed").map((op) => `${String(op["type"])}.${String(op["field"])}`);
  if (kinds.length === 0) return {};
  try {
    const items = obj(await ctx.call?.("schema.diff", { ops }))["items"];
    if (!Array.isArray(items)) return null;
    const out: Emptied = {};
    for (const i of list(items)) {
      const column = kinds.find((k) => i["itemKey"] === `field.retype:${k}`);
      if (column === undefined || typeof i["lost"] !== "number") continue;
      // the same column twice in one call: the card says the worse of the two
      if ((out[column]?.lost ?? -1) < i["lost"]) out[column] = { lost: i["lost"], of: Number(i["affectedRows"]) };
    }
    return out;
  } catch {
    return null; // the press then says Vyre can not check it, and does nothing
  }
}
