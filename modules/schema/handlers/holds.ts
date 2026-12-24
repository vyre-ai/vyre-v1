// What a legal hold sees of a record type: every record in it, those in Trash too, and who made or owns each. A held record keeps its values, so nothing is dropped from its type and a drop of before is not cleaned up.
import { heldAmong } from "../../../packages/contracts/src/legal-hold.ts";
import type { HoldItem } from "../../../packages/contracts/src/legal-hold.ts";
import { turns } from "../../../lib/yield-loop.ts";
import type { SchemaCtx, SchemaDeps } from "../projections.ts";
import { heldRows } from "./apply.ts";

export type HoldAsker = Pick<SchemaCtx, "trace" | "call">;

const CHUNK = 500;
const NAME = /^[a-z][a-z0-9_]{0,62}$/;

function hasTable(deps: SchemaDeps, name: string): boolean {
  return (deps.tx.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?", name)?.n ?? 0) > 0;
}

const tableOf = (deps: SchemaDeps, type: string): string | null => (NAME.test(type) && hasTable(deps, `rt_${type}`) ? `rt_${type}` : null);

/** Records of a type, each with who made it and who owns it. */
export function withPeople(deps: SchemaDeps, type: string, ids: readonly string[]): HoldItem[] {
  const meta = hasTable(deps, "records_row_meta");
  const table = tableOf(deps, type);
  return ids.map((id) => {
    const made = meta ? deps.tx.get<{ by: unknown }>("SELECT owner AS by FROM records_row_meta WHERE type = ? AND id = ?", type, id)?.by : null;
    const own = table ? deps.tx.get<{ by: unknown }>(`SELECT json_extract(data, '$.owner') AS by FROM ${table} WHERE id = ?`, id)?.by : null;
    return { id, under: [made, own].filter((v): v is string => typeof v === "string" && v !== "") };
  });
}

/** Is a record of this type held? `more` are the records of a Trash entry (recordsIn): a dropped type has no table any more. */
export async function typeHeld(deps: SchemaDeps, ctx: HoldAsker, type: string, more: readonly HoldItem[] = []): Promise<boolean> {
  if (heldRows(deps, type) > 0) return true;
  const table = tableOf(deps, type);
  const turn = turns(5); // other work goes on between two pages, as in the purge itself
  const heldIn = async (items: readonly HoldItem[]): Promise<boolean> => {
    await turn();
    return (await heldAmong(ctx, items)).held.size > 0;
  };
  for (let i = 0; i < more.length; i += CHUNK) if (await heldIn(more.slice(i, i + CHUNK))) return true;
  if (!table) return false;
  for (let after = ""; ; ) {
    const page = deps.tx.all<{ id: string }>(`SELECT id FROM ${table} WHERE id > ? ORDER BY id LIMIT ${CHUNK}`, after);
    if (page.length === 0) return false;
    if (await heldIn(withPeople(deps, type, page.map((r) => r.id)))) return true;
    after = page[page.length - 1]!.id;
  }
}

/** The records whose values a Trash entry keeps, with the people the entry names for them: the list of who made what goes with the type. An entry that cannot be read is not cleaned: the error goes on. */
export function recordsIn(payload: string): HoldItem[] {
  const p = JSON.parse(payload) as { values?: Record<string, unknown>; rows?: { id: string }[]; people?: Record<string, string[]> };
  return [...Object.keys(p.values ?? {}), ...(p.rows ?? []).map((r) => r.id)].map((id) => ({ id, under: p.people?.[id] ?? [] }));
}
