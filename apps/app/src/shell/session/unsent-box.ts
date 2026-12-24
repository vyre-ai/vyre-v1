// Where this device keeps words that are still on their way (ui/src/v2/outbox.ts): one box per Space, holding one person's. Another person signing in finds it removed, and so
// does a sign-out (stored.ts). Null: there is no storage, so nothing can be kept.
import type { KeyValueStore } from "./stored.ts";

const name = (spaceId: string): string => `vyre.unsent.${spaceId}`;
export const dropUnsent = (store: KeyValueStore | undefined, spaceId: string): void => store?.removeItem(name(spaceId));

export function unsentBox(store: KeyValueStore | undefined, spaceId: string, personId: string): Pick<KeyValueStore, "getItem" | "setItem"> | null {
  if (!store) return null;
  const at = name(spaceId);
  const mine = (): string | null => {
    const raw = store.getItem(at);
    if (raw === null) return null;
    let box: { person?: unknown; words?: unknown } = {};
    try {
      box = JSON.parse(raw) as typeof box;
    } catch {
      box = {};
    }
    if (box.person === personId && typeof box.words === "string") return box.words;
    store.removeItem(at);
    return null;
  };
  try {
    mine();
  } catch {
    return null; // storage that refuses even to be read
  }
  return { getItem: mine, setItem: (_k, words) => store.setItem(at, JSON.stringify({ person: personId, words })) };
}
