// Old chats stay in the person's Personal Space on their own computer. A company's Home says so once: here is where this device finds that Space, and remembers that it was said.
import { isLoopbackUrl } from "../../../../client/src/gateway/local-key.ts";
import type { SpaceRow } from "../shell/session/known-spaces.ts";
import type { KeyValueStore } from "../shell/session/stored.ts";

type Here = { space: { id: string; kind: string }; me: { id: string } };
const nameOf = (h: Here): string => `vyre.oldchats.told.${h.space.id}.${h.me.id}`;

/** The Mac app: only there does this computer hold a Personal Space. */
export const inDesktopApp = (g: unknown = globalThis): boolean =>
  typeof (g as { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__?.core?.invoke === "function";

/** The Personal Space on this computer, when this company's Home has yet to say that the old chats are there. */
export function chatsAt(h: Here, rows: readonly SpaceRow[], store: KeyValueStore | undefined, desktop: boolean): SpaceRow | null {
  if (!desktop || h.space.kind !== "team" || !store) return null;
  try {
    if (store.getItem(nameOf(h)) !== null) return null;
  } catch {
    return null; // storage that can not be read could never remember it was said
  }
  return rows.find((r) => r.kind === "personal" && r.via === "app" && isLoopbackUrl(r.address)) ?? null;
}

export function keepTold(h: Here, store: KeyValueStore | undefined): void {
  try {
    store?.setItem(nameOf(h), "1");
  } catch {
    return; // full storage: it is said again next time, which does no harm
  }
}
