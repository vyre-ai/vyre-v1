// Taking something out of an agent's own folder shows it to whoever sees the place it lands in, so only somebody who may share it does that. For a private agent that is its own person.
// Moving inside the folder, and copying out, stay open to whoever may.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { isHostOwnService } from "../../../lib/trust.ts";
import { fail, one } from "./tree.ts";

/** This folder and the ones above it, nearest first, with the key that marks an agent's own. */
function upward(ctx: Ctx, folderId: string): { id: string; agents: boolean; agentId: string | undefined }[] {
  const out: { id: string; agents: boolean; agentId: string | undefined }[] = [];
  for (let at: unknown = folderId; typeof at === "string" && at !== ""; ) {
    const row = one(ctx, "SELECT * FROM files_folder WHERE id = ?", at);
    if (!row) break;
    const agentId = /^agent:(.+)$/.exec(String(row.system_key ?? ""))?.[1];
    out.push({ id: String(row.id), agents: agentId !== undefined, agentId });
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

/** The two files that say how an agent is set up. */
const AGENT_PAGES = ["AGENT.md", "agent.toml"];

type Page = { id: unknown; name: unknown; folder_id: unknown; version: unknown; updated_by: unknown };

/**
 * The earlier versions of this file this person may not open. A set-up page can hold the words of the job it was written on. A teammate made for a project or a chat is handed to somebody else when its
 * person leaves, so its history opens only for a person who wrote the first page themself. A page an agent wrote for any other agent stays with the person that agent belongs to.
 * An agent is never let through, also not the one that wrote the page.
 * Somebody else who just saved the page still gets the one before, which is what Undo restores.
 */
export async function hiddenVersions(ctx: Ctx, file: Page): Promise<(n: unknown) => boolean> {
  const none = () => false;
  if (isHostOwnService(ctx.principal) || !AGENT_PAGES.includes(String(file.name))) return none;
  const home = upward(ctx, String(file.folder_id)).find((f) => f.agentId !== undefined);
  if (!home) return none;
  const first = one(ctx, "SELECT * FROM files_file_version WHERE file_id = ? AND n = ?", String(file.id), 1);
  const wrote = String(first?.actor ?? "");
  const now = Number(file.version);
  // an agent can be asked by anybody in its chat to read this out, so only a person is ever let through
  const person = ctx.principal.kind === "person";
  const hidden = (n: unknown) => Number(n) !== now && !(person && String(file.updated_by) === ctx.principal.id && Number(n) === now - 1);
  try {
    const got = (await ctx.call!("agents.get", { agentId: home.agentId })) as { agent?: { ownerId?: string; teammateOf?: string } };
    // whose teammate it is now says nothing about who may read the job: that may have changed hands
    if (got.agent?.teammateOf !== undefined) return person && wrote === ctx.principal.id ? none : hidden;
    return got.agent?.ownerId !== ctx.principal.id && wrote.startsWith("agt_") ? hidden : none;
  } catch {
    return hidden; // who it belongs to could not be asked
  }
}

/** Refuse to open a hidden version; it reads as if it were not there. */
export async function keepsOldPages(ctx: Ctx, file: Page, n: unknown): Promise<void> {
  if ((await hiddenVersions(ctx, file))(n)) fail(ctx, "validation.not_found", "That version is not on this file.");
}
