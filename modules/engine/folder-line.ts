// What an agent is told when its chat is in a folder: which folder, by name and path, that "here" means it, and when it is empty. A folder on a computer is never called empty: the server's listing of it says nothing about what is there. Read as the asker, so a folder closed to them is not named.
/** How far up a path is walked. */
const DEEPEST = 8;

type Read = <T>(cap: string, input: unknown, asker: string) => Promise<T | undefined>;
interface Folder {
  folder?: { name?: unknown; parentId?: unknown; source?: { mountId?: unknown } };
}

export async function folderLine(read: Read, folderId: string, asker: string, short: (s: unknown) => string): Promise<string | undefined> {
  const names: string[] = [];
  let at: string | undefined = folderId;
  let mountId: unknown;
  while (at !== undefined && names.length < DEEPEST) {
    const got: Folder | undefined = await read<Folder>("files.folder.get", { folderId: at }, asker);
    if (typeof got?.folder?.name !== "string") break;
    if (names.length === 0) mountId = got.folder.source?.mountId;
    names.unshift(short(got.folder.name));
    at = typeof got.folder.parentId === "string" ? got.folder.parentId : undefined;
  }
  if (names.length === 0) return undefined;
  const named = `This chat was started in the folder "${names.join("/")}" (folderId ${folderId}). That folder is what the person means by "here" or "this folder".`;
  if (typeof mountId === "string" && (await onAComputer(read, mountId, asker)))
    return (
      `${named} It is on their computer: it is your work folder, with its files in it. Look there before you say anything about what it holds. Do not use files_list for it. ` +
      "What you make or save for this chat belongs in it (not their Personal folder)."
    );
  const ls = await read<{ files?: unknown[]; folders?: unknown[] }>("files.list", { folder: folderId, limit: 1 }, asker);
  const empty = ls !== undefined && (ls.files?.length ?? 0) + (ls.folders?.length ?? 0) === 0 ? " It is empty so far." : "";
  return (
    `${named}${empty} ` +
    "Its files are in your work folder when you have one; else use files_list and files_read with that folderId. What you make or save for this chat belongs in that folder: write it in your work folder, or files_create with that folderId (not their Personal folder)."
  );
}

/** A mount whose kind cannot be read counts as a computer: better to send the agent to look than to tell it there is nothing. */
async function onAComputer(read: Read, mountId: string, asker: string): Promise<boolean> {
  try {
    return (await read<{ mount?: { kind?: unknown } }>("mounts.get", { mountId }, asker))?.mount?.kind === "local";
  } catch {
    return true;
  }
}
