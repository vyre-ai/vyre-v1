// What this person used last: the folders they opened and who they started a chat with. Kept on this device, one person's per Space: the host says where,
// and signing out removes it.
type Disk = { getItem(k: string): string | null; setItem(k: string, v: string): void };

export interface Folder {
  id: string;
  name: string;
}

const FOLDERS = "vyre.folders";
const WHO = "vyre.files.who";
const KEPT = 5;
let disk: Disk | null = null;
export function keepFoldersIn(d: Disk | null): void {
  disk = d;
}

function read(key: string): unknown {
  try {
    return JSON.parse(disk?.getItem(key) ?? "null");
  } catch {
    return null; // unreadable: nothing was kept
  }
}
function keep(key: string, value: unknown): void {
  try {
    disk?.setItem(key, JSON.stringify(value));
  } catch {
    return; // storage that is full: these are only shortcuts
  }
}

/** Newest first. */
export function recentFolders(): Folder[] {
  const list = read(FOLDERS);
  return Array.isArray(list) ? (list as Folder[]).filter((f) => typeof f?.id === "string" && typeof f?.name === "string") : [];
}
export function usedFolder(f: Folder): void {
  if (f.id && f.name) keep(FOLDERS, [{ id: f.id, name: f.name }, ...recentFolders().filter((x) => x.id !== f.id)].slice(0, KEPT));
}

export function lastWho(): string {
  const w = read(WHO);
  return typeof w === "string" ? w : "";
}
export const keepWho = (id: string): void => keep(WHO, id);
