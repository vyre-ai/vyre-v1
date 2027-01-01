// What this person used last: the folders they opened and who they started a chat with. Kept on this device, one person's per Space: the host says where,
// and signing out removes it.
type Disk = { getItem(k: string): string | null; setItem(k: string, v: string): void };

export interface Folder {
  id: string;
  name: string;
}

// One entry for both: the host gives this module one slot, so two names would write over each other.
const NAME = "vyre.folders";
const KEPT = 5;
let disk: Disk | null = null;
export function keepFoldersIn(d: Disk | null): void {
  disk = d;
}

function read(): { folders: Folder[]; who: string } {
  let v: unknown = null;
  try {
    v = JSON.parse(disk?.getItem(NAME) ?? "null");
  } catch {
    v = null; // unreadable: nothing was kept
  }
  const o = (Array.isArray(v) ? { folders: v } : (v ?? {})) as { folders?: unknown; who?: unknown };
  const folders = Array.isArray(o.folders) ? (o.folders as Folder[]).filter((f) => typeof f?.id === "string" && typeof f?.name === "string") : [];
  return { folders, who: typeof o.who === "string" ? o.who : "" };
}
function keep(value: { folders: Folder[]; who: string }): void {
  try {
    disk?.setItem(NAME, JSON.stringify(value));
  } catch {
    return; // storage that is full: these are only shortcuts
  }
}

/** Newest first. */
export const recentFolders = (): Folder[] => read().folders;
export function usedFolder(f: Folder): void {
  const had = read();
  if (f.id && f.name) keep({ ...had, folders: [{ id: f.id, name: f.name }, ...had.folders.filter((x) => x.id !== f.id)].slice(0, KEPT) });
}

export const lastWho = (): string => read().who;
export const keepWho = (id: string): void => keep({ ...read(), who: id });
