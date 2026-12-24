// What a legal hold sees of a file or a folder: the thing itself, who owns it, who wrote a version of it, and every folder above it. A folder is asked about with everything in it, because deleting it takes all of that along.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { heldAmong, onHold } from "../../../packages/contracts/src/legal-hold.ts";
import type { HoldItem } from "../../../packages/contracts/src/legal-hold.ts";

type Row = Record<string, unknown>;
type Db = Pick<Ctx, "db">;
const rows = (ctx: Db, sql: string, id: unknown): Row[] => ctx.db.all(sql, id) as Row[];

/** This folder and every folder above it. */
function upward(ctx: Db, parent: unknown): Set<string> {
  const seen = new Set<string>();
  for (let at = parent; at && !seen.has(String(at)); ) {
    seen.add(String(at));
    at = rows(ctx, "SELECT * FROM files_folder WHERE id = ?", at)[0]?.["parent_id"];
  }
  return seen;
}

function itemOf(ctx: Db, row: Row, parent: unknown, writers: string[] = []): HoldItem {
  const owner = row["owner"] ? [String(row["owner"])] : [];
  return { id: String(row["id"]), under: [...new Set([...owner, ...writers, ...upward(ctx, parent)])] };
}

export const fileHoldItem = (ctx: Db, file: Row): HoldItem =>
  itemOf(
    ctx,
    file,
    file["folder_id"],
    rows(ctx, "SELECT * FROM files_file_version WHERE file_id = ?", file["id"]).flatMap((v) => (v["actor"] ? [String(v["actor"])] : [])),
  );

/** A held folder keeps what is in it, so nothing leaves it: a move out of one would be the way around the hold. Within the held folder things move as always. */
export async function staysInHeldFolder(ctx: Ctx, what: "file" | "folder", from: unknown, to: unknown): Promise<void> {
  const still = upward(ctx, to);
  const left = [...upward(ctx, from)].filter((id) => !still.has(id));
  const { held } = await heldAmong(ctx, left.map((id) => ({ id })));
  if (held.size > 0) onHold(ctx, what, "moved out of its folder");
}

/** The folder and everything in it. */
export function folderHoldItems(ctx: Db, folder: Row): HoldItem[] {
  return [
    itemOf(ctx, folder, folder["parent_id"]),
    ...rows(ctx, "SELECT * FROM files_file WHERE folder_id = ?", folder["id"]).map((f) => fileHoldItem(ctx, f)),
    ...rows(ctx, "SELECT * FROM files_folder WHERE parent_id = ?", folder["id"]).flatMap((c) => folderHoldItems(ctx, c)),
  ];
}
