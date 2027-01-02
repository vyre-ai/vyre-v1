// The bytes of a file on their way to a page, sent to browserd in pieces (one call to it has a size limit). Held in memory only and gone once taken.
import { badInput } from "../../agent-computer/agentd/errors.ts";

const MAX_CHARS = 14_000_000;
const MAX_HELD = 4;

export function createUploads(): { put(profileId: string, upload: string, data: string): void; take(profileId: string, upload: string): string | undefined } {
  const held = new Map<string, string>();
  return {
    put(profileId, upload, data) {
      const key = `${profileId}|${upload}`;
      const all = (held.get(key) ?? "") + data;
      held.delete(key);
      if (all.length > MAX_CHARS) throw badInput("That file is too large to upload.");
      // a call that never came to take its file leaves nothing behind for long
      if (held.size >= MAX_HELD) held.delete(held.keys().next().value as string);
      held.set(key, all);
    },
    take(profileId, upload) {
      const key = `${profileId}|${upload}`;
      const all = held.get(key);
      held.delete(key);
      return all;
    },
  };
}
