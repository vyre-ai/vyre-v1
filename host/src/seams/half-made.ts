// The folder of an agent that never came (modules/agents/handlers/half-made.ts). It is closed to everybody but the person it belongs to, the server too, so it goes through the door as that person, with
// the rights they hold at that moment.
import type { PeopleDeps } from "./people.ts";

export interface HalfMade {
  /** The folder made for this agent, unless it is in the Trash. */
  folderOf(agentId: string): string | undefined;
  /** files.folder.delete, as whoever the folder belongs to now. */
  trash(folderId: string): Promise<void>;
}

export function halfMadeFor(d: PeopleDeps): HalfMade {
  return {
    folderOf: (agentId) =>
      (d.db.all("SELECT id FROM files_folder WHERE system_key = ? AND deleted_at IS NULL", `agent:${agentId}`) as { id: string }[])[0]?.id,
    async trash(folderId) {
      if (!d.asPerson) throw new Error("files cannot be reached");
      let owner: string | undefined;
      for (const r of d.access().allResources()) if (r.id === folderId && r.type === "folder") owner = r.owner_id ?? undefined;
      if (!owner?.startsWith("usr_")) throw new Error("the folder belongs to no person");
      await d.asPerson("files.folder.delete", { folderId }, owner);
    },
  };
}
