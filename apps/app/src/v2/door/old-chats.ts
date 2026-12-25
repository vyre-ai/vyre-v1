// The old chats on this computer, for the welcome and for the start after it: the Mac app's finder, the time, and where this person's note of how far they came in is kept.
import { desktopSessionImporter } from "../../../../../client/src/session-import/desktop.ts";
import { desktopFolderFinder } from "../../../../../client/src/session-import/folders.ts";
import type { SessionImporter } from "../../../../../client/src/session-import/desktop.ts";
import type { ChatFinder } from "../../../../../ui/src/v2/welcome/bring.ts";
import type { KeyValueStore } from "../../shell/session/stored.ts";
import { unsentBox } from "../../shell/session/unsent-box.ts";

/** Null in a browser and on a phone: there are no chats to find. */
export function oldChats(
  store: KeyValueStore | undefined,
  spaceId: string,
  person: () => string | undefined,
  importer: SessionImporter | undefined = desktopSessionImporter(),
): ChatFinder | null {
  if (!importer) return null;
  return {
    ...importer,
    folders: desktopFolderFinder(),
    now: () => Math.round(performance.timeOrigin + performance.now()),
    keep: () => {
      const me = person();
      return me ? unsentBox(store, spaceId, me, "chats") : null;
    },
  };
}
