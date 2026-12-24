// What of memory is on legal hold (packages/contracts/src/legal-hold.ts). A fact is held by who it is about, who said it, whose memory it is in, and the chat, file or place it came from; a page by whose it is and who
// it is about; a note by whose it is and by its file. Everything that deletes memory for good asks here before the first row goes.
import { askHeld, heldAmong } from "../../packages/contracts/src/legal-hold.ts";
import type { HoldItem } from "../../packages/contracts/src/legal-hold.ts";
import { ensure, orNull, rowsOf } from "./projections.ts";
import type { MemCtx } from "./projections.ts";

type Row = Record<string, unknown>;
type Db = Pick<MemCtx["db"], "all">;

const item = (r: Row, id: string, under: readonly string[]): HoldItem => ({
  id: String(r[id]),
  under: under.map((k) => orNull(r[k])).filter((x): x is string => x !== null),
});
export const factItem = (r: Row): HoldItem =>
  item(r, "id", ["subject", "source_person", "owner_ref", "source_ref", "agent_id", "project_id", "place_id", "parent_id"]);
export const pageItem = (r: Row): HoldItem => item(r, "page_id", ["owner_ref", "subject_ref", "agent_id", "project_id"]);
export const noteItem = (r: Row): HoldItem => item(r, "note_id", ["owner_ref", "file_id", "agent_id", "project_id"]);

/** A fact and what is erased with it: its promoted copies, and every earlier version of it (the rows it replaced, which still hold the old words). */
export function withCopies(db: Db, ids: readonly string[]): Set<string> {
  const all = new Set(ids);
  for (const id of all)
    // a Set hands over what is added while it is walked, so copies of copies are found too
    for (const c of [
      ...(db.all("SELECT id FROM memory_facts WHERE promoted_from = ?", id) as Row[]),
      ...(db.all("SELECT replaces AS id FROM memory_facts WHERE id = ? AND replaces IS NOT NULL", id) as Row[]),
    ])
      all.add(String(c["id"]));
  return all;
}

export function factItems(db: Db, ids: Iterable<string>): HoldItem[] {
  return [...ids].flatMap((id) => (db.all("SELECT * FROM memory_facts WHERE id = ?", id) as Row[]).map(factItem));
}

/** Is this fact, with all that would go with it, or this note on hold? Asked by governance before it erases a person's data. */
export async function memoryHeld(ctx: MemCtx, input: { factId?: string; noteId?: string }): Promise<{ held: boolean }> {
  ensure(ctx.db);
  if (input.factId) return { held: (await heldAmong(ctx, factItems(ctx.db, withCopies(ctx.db, [input.factId])))).held.size > 0 };
  const note = rowsOf(ctx.db, "SELECT * FROM memory_notes WHERE note_id = ?", input.noteId ?? "")[0];
  if (!note) return { held: false };
  if ((await heldAmong(ctx, [noteItem(note)])).held.size > 0) return { held: true };
  return { held: await askHeld(ctx, "files.held", { fileId: note["file_id"] }) }; // files knows the folders above it and who owns it
}
