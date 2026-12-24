// Taking something out of an agent's own folder shows it to whoever sees the place it lands in, so only somebody who may share it does that. For a private agent that is its own person.
// Moving inside the folder, and copying out, stay open to whoever may.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { isHostOwnService } from "../../../lib/trust.ts";
import { fail, one } from "./tree.ts";

/** This folder and the ones above it, nearest first, with the key that marks an agent's own. */
function upward(ctx: Ctx, folderId: string): { id: string; agents: boolean }[] {
  const out: { id: string; agents: boolean }[] = [];
  for (let at: unknown = folderId; typeof at === "string" && at !== ""; ) {
    const row = one(ctx, "SELECT * FROM files_folder WHERE id = ?", at);
    if (!row) break;
    out.push({ id: String(row.id), agents: /^agent:/.test(String(row.system_key ?? "")) });
    at = row.parent_id;
  }
  return out;
}

export async function keepsInAgentFolder(
  ctx: Ctx,
  thing: { type: "file" | "folder"; id: string },
  fromFolderId: string,
  toFolderId: string,
): Promise<void> {
  // the server's own filing moves folders about, and shows nothing to anybody new
  if (isHostOwnService(ctx.principal)) return;
  const home = upward(ctx, fromFolderId).find((f) => f.agents);
  if (!home || upward(ctx, toFolderId).some((f) => f.id === home.id)) return;
  const res = (await ctx.call!("access.shares_of", { resource: thing })) as { can?: { share?: boolean } };
  if (res.can?.share !== true)
    fail(ctx, "permission.no_grant", "Only somebody who may share this can move it out of the agent's folder.");
}
