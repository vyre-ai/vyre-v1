// While a held send goes out, the files the person read are pinned to the version and name they read. Whoever loads a file bytes to send them asks here, and refuses anything else.
// The look at Allow happens first and the bytes are loaded later: without this a change in between would leave unread.

export interface Pin {
  fileId: string;
  version: number;
  name: string;
}

const pins = new Map<string, Pin[]>();

/** Pin these files; call what it returns when the send is over. */
export function pinFiles(list: readonly Pin[]): () => void {
  for (const p of list) pins.set(p.fileId, [...(pins.get(p.fileId) ?? []), p]);
  return () => {
    for (const p of list) {
      const rest = (pins.get(p.fileId) ?? []).filter((x) => x !== p);
      if (rest.length) pins.set(p.fileId, rest);
      else pins.delete(p.fileId);
    }
  };
}

/** Is this what was read by everyone whose send is going out right now? A file nobody pinned is. */
export const asPinned = (fileId: string, version: unknown, name: unknown): boolean => (pins.get(fileId) ?? []).every((p) => p.version === version && p.name === name);
export const isPinned = (fileId: string): boolean => pins.has(fileId);
