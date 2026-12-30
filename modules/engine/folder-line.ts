// What an agent is told when its chat is in a folder: which folder, by name and path, that "here" means it, and when it is empty. Read as the asker, so a folder closed to them is not named.
/** How far up a path is walked. */
const DEEPEST = 8;

type Read = <T>(cap: string, input: unknown, asker: string) => Promise<T | undefined>;
interface Folder {
  folder?: { name?: unknown; parentId?: unknown };
}

export async function folderLine(read: Read, folderId: string, asker: string, short: (s: unknown) => string): Promise<string | undefined> {
  const names: string[] = [];
  let at: string | undefined = folderId;
  while (at !== undefined && names.length < DEEPEST) {
    const got: Folder | undefined = await read<Folder>("files.folder.get", { folderId: at }, asker);
    if (typeof got?.folder?.name !== "string") break;
    names.unshift(short(got.folder.name));
    at = typeof got.folder.parentId === "string" ? got.folder.parentId : undefined;
  }
  if (names.length === 0) return undefined;
  const ls = await read<{ files?: unknown[]; folders?: unknown[] }>("files.list", { folder: folderId, limit: 1 }, asker);
  const empty = ls !== undefined && (ls.files?.length ?? 0) + (ls.folders?.length ?? 0) === 0 ? " It is empty so far." : "";
  return (
    `This chat was started in the folder "${names.join("/")}" (folderId ${folderId}). That folder is what the person means by "here" or "this folder".${empty} ` +
    "Its files are in your work folder when you have one; else use files_list and files_read with that folderId. What you make or save for this chat belongs in that folder: write it in your work folder, or files_create with that folderId (instead of files_create with no folder)."
  );
}
