// Where this device keeps words that are still on their way (ui/src/v2/outbox.ts): one box per Space, holding one person's. Another person signing in finds it removed, and so
// does a sign-out (stored.ts). Null: there is no storage, so nothing can be kept.
import type { KeyValueStore } from "./stored.ts";

/** Five boxes: your chat with the Assistant, messages on their way, deletes that wait for Undo (all ui/src/v2/outbox.ts), words typed and not sent (ui/src/v2/kept-words.ts), and the models picked lately (ui/src/v2/recent-models.ts). */
type Kind = "unsent" | "deleting" | "drafts" | "main" | "models";
const name = (spaceId: string, kind: Kind): string => `vyre.${kind}.${spaceId}`;
export const dropUnsent = (store: KeyValueStore | undefined, spaceId: string): void => {
  store?.removeItem(name(spaceId, "unsent"));
  store?.removeItem(name(spaceId, "deleting"));
  store?.removeItem(name(spaceId, "drafts"));
  store?.removeItem(name(spaceId, "main"));
  store?.removeItem(name(spaceId, "models"));
};

export function unsentBox(store: KeyValueStore | undefined, spaceId: string, personId: string, kind: "unsent" | "drafts" | "models" = "unsent"): Pick<KeyValueStore, "getItem" | "setItem"> | null {
  if (!store) return null;
  // the outbox keeps two lists in what it is given: in one place, the one would be read as the other
  const at = (k: string): string => name(spaceId, k === "vyre.deleting" ? "deleting" : k === "vyre.main" ? "main" : kind);
  const mine = (k: string): string | null => {
    const raw = store.getItem(at(k));
    if (raw === null) return null;
    let box: { person?: unknown; words?: unknown } = {};
    try {
      box = JSON.parse(raw) as typeof box;
    } catch {
      box = {};
    }
    if (box.person === personId && typeof box.words === "string") return box.words;
    store.removeItem(at(k));
    return null;
  };
  try {
    mine("vyre.unsent");
    mine("vyre.deleting");
    mine("vyre.main");
  } catch {
    return null; // storage that refuses even to be read
  }
  return { getItem: mine, setItem: (k, words) => store.setItem(at(k), JSON.stringify({ person: personId, words })) };
}
