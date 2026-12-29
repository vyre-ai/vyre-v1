// Who can open a project's files: read the same way and said in the same words wherever a project is shown.
export interface FilesOpen {
  /** the project's record: closing it closes its files too */
  recordId: string;
  /** not everyone in the company can open them */
  limited: boolean;
  mayLimit: boolean;
}

export const FILES_OPEN = "Everyone in the company can open its files. Only the people in it can read the chat.";
export const FILES_LIMITED = "Only added people can open its files.";
export const FILES_LIMIT = "Limit to added people";

export const filesSentence = (f: FilesOpen): string => (f.limited ? FILES_LIMITED : FILES_OPEN);

type Call = (cap: string, input: unknown) => Promise<unknown>;
export interface Reach { level?: string; limited?: boolean }

export const reachItems = (recordId: string, folderId: string): { items: { type: "record" | "folder"; id: string }[] } => ({ items: [{ type: "record", id: recordId }, { type: "folder", id: folderId }] });

/** What the two answers, record then folder, mean. Not known is undefined, and then nothing is said. */
export function filesOpenOf(recordId: string, items: Reach[]): FilesOpen | undefined {
  const [record, folder] = items;
  if (!record || !folder || record.level === "none") return undefined;
  // a folder closed by hand may be closed to the reader themselves
  const limited = record.limited === true || folder.limited === true || folder.level === "none";
  return { recordId, limited, mayLimit: !limited && record.level === "manage" };
}

export async function readFilesOpen(call: Call, recordId: string, folderId: string): Promise<FilesOpen | undefined> {
  if (!recordId || !folderId) return undefined;
  try {
    return filesOpenOf(recordId, ((await call("access.reach", reachItems(recordId, folderId))) as { items?: Reach[] }).items ?? []);
  } catch { // standard-ok: a screen without the line says nothing false
    return undefined;
  }
}

export const limitCall = (recordId: string): { resource: { type: "record"; id: string }; audience: "added" } => ({ resource: { type: "record", id: recordId }, audience: "added" });
