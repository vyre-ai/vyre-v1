// The models a person picked lately, kept on this device. One person's per Space: the host says where, and signing out removes them.
type Disk = { getItem(k: string): string | null; setItem(k: string, v: string): void };

const NAME = "vyre.models";
const KEPT = 8;
let disk: Disk | null = null;
export function keepModelsIn(d: Disk | null): void {
  disk = d;
}

/** Newest first. */
export function recentModels(): string[] {
  try {
    const list: unknown = JSON.parse(disk?.getItem(NAME) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return []; // unreadable: nothing was kept
  }
}

export function usedModel(id: string): void {
  if (!disk || !id) return;
  try {
    disk.setItem(NAME, JSON.stringify([id, ...recentModels().filter((x) => x !== id)].slice(0, KEPT)));
  } catch {
    return; // storage that is full: the list is only a shortcut
  }
}
