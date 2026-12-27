// Who sees less of a record than the person it was read for, for the check on an agent's words (lib/answer-closed.ts). Opening a record is not seeing all of it: a role or a share can hide a field, and a field can be labelled above what somebody may see.
import { authorize } from "../../../kernel/src/authorize/index.ts";
import type { AccessSnapshot } from "../../../kernel/src/authorize/index.ts";
import type { TypeDef } from "../../../kernel/src/store/types.ts";
import type { RawDb } from "../ctx/db.ts";
import { sensitivityOf } from "./record-sensitivity.ts";

type Rows = Pick<RawDb, "all">;
const SAFE_TYPE = /^[a-z][a-z0-9_]*$/;

/** The record as it is stored in the Space store, with its type. The type it is filed under is tried first. One in the Trash counts too: who may open it is asked elsewhere. */
function stored(db: Rows, id: string, under: string | null): { def: TypeDef; data: Record<string, unknown> } | null {
  const defs = (db.all("SELECT def FROM rs_types") as { def: string }[]).map((r) => JSON.parse(r.def) as TypeDef);
  defs.sort((a, b) => Number(b.name === under) - Number(a.name === under));
  for (const def of defs) {
    if (!SAFE_TYPE.test(def.name)) continue;
    const row = db.all(`SELECT data FROM rt_${def.name} WHERE id = ?`, id)[0] as { data: string } | undefined;
    if (row) return { def, data: JSON.parse(row.data) as Record<string, unknown> };
  }
  return null;
}

/**
 * Does nobody of these people open the record with a field missing? Whoever can not open it at all is no reason to say no: that is the other question. A field that none of `askers` sees does not count: it
 * was never read for them. A record that can not be read counts as one with something missing.
 */
export function nothingMissing(o: { db: Rows; snap: AccessSnapshot; now: number }, people: readonly string[], id: string | null, askers: readonly string[]): boolean {
  const resource = id === null ? null : o.snap.resource(id);
  if (id === null || !resource || resource.type !== "record") return false;
  const found = stored(o.db, id, resource.parent_id);
  if (!found) return false;
  const { def, data } = found;
  const labels = sensitivityOf(def);
  /** The fields this person does not see; null when they can not open the record. */
  const missing = (person: string): string[] | null => {
    // with its row, because a share of only some rows says no without it
    const said = authorize(o.snap, { principal: person, action: { perm: null, level: "view" }, resource: { type: "record", id }, row: { ...data, id, owner_id: resource.owner_id }, now: o.now });
    if (said.effect !== "allow") return null;
    const hidden = new Set(said.scope?.hiddenFields ?? []);
    const ceiling = said.scope?.labelCeiling ?? -1;
    const above = (f: string): boolean => Math.max(labels[f] ?? 3, o.snap.fieldLabel(def.name, f), o.snap.fieldLabel("record", f)) > ceiling;
    return def.fields.map((f) => f.name).filter((f) => hidden.has(f) || above(f));
  };
  const unseen = askers.map((p) => new Set(missing(p) ?? []));
  const known = (f: string): boolean => unseen.length === 0 || unseen.some((fields) => !fields.has(f));
  return people.every((p) => !(missing(p) ?? []).some(known));
}
