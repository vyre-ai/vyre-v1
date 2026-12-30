// Which calls carry the folder lent to a chat\x27s agent. Reading and saving only, by name: deleting, moving, renaming and sharing sit at the same access level as saving, so the level alone would not keep them out.
export const LENT_CALLS: ReadonlySet<string> = new Set([
  "files.list",
  "files.folder.get",
  "files.get",
  "files.read",
  "files.agent_states",
  "files.create",
  "files.create_many",
  "files.write",
  "files.upload_url",
  "files.folder.create",
]);

/** A side thread has no folder of its own: it works where the chat it hangs from does. Threads nest one deep. */
const STEPS = 3;

type Rows = { all(sql: string, ...args: string[]): unknown[] };

/** The folder lent in this chat: that of the nearest chat above that is in one, when a person put it there. */
export function lentFolder(db: Rows, threadId: string): { folder: string; person: string } | undefined {
  let at: string | null = threadId;
  for (let step = 0; step < STEPS && at !== null; step++) {
    const t = db.all(
      "SELECT t.folderId AS folderId, t.parentThreadId AS parentThreadId, f.folder AS lent, f.person AS person FROM chat_thread t LEFT JOIN chat_folder_by f ON f.thread = t.id WHERE t.id = ?",
      at,
    )[0] as { folderId: string | null; parentThreadId: string | null; lent: string | null; person: string | null } | undefined;
    if (!t) return undefined;
    if (t.folderId) return t.lent === t.folderId && t.person !== null ? { folder: t.folderId, person: t.person } : undefined;
    at = t.parentThreadId;
  }
  return undefined;
}
