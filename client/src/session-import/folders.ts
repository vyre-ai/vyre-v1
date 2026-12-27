// What a person has set up around their work with AI apps on this computer, by project folder: chats, instructions, skills and saved memory.
// The Mac app gives names and sizes. The text of one thing comes after the person chose it, and passwords, keys and characters nobody can see are cut out before anything else gets it.
import { cutSecrets } from "../../../lib/import-text.ts";
import { cutHidden } from "../../../lib/visible-text.ts";
import type { Invoke } from "../connection/desktop-link.ts";

export interface FolderItem {
  key: string;
  kind: "instructions" | "skill" | "memory";
  name: string;
  bytes: number;
  /** The folder of the Claude account it belongs to; nothing for what belongs to none. */
  account?: string | null;
}
export interface FoundFolder {
  key: string;
  /** "you" is what is used in every project; "loose" holds chats that belong to no folder. */
  kind: "project" | "you" | "loose";
  name: string;
  /** Where it is, as a person writes it: two folders can have one name. */
  place: string | null;
  /** The folder was moved or deleted. Its chats and memory are still here. */
  gone: boolean;
  gitOriginUrl: string | null;
  updatedAt: string | null;
  /** The session keys of its chats, newest first. */
  chats: string[];
  items: FolderItem[];
  /** Instruction files in folders inside a project. They are not brought over; only their number is known. */
  inner?: number;
}
export interface FolderText {
  /** The file name; for a skill, its place inside the skill. */
  path: string;
  text: string;
  /** Something that looked like a password or a key was cut out, so the person can be told. */
  cut: boolean;
}
export interface FolderFinder {
  /** Undefined when this Mac app is older than the finder. */
  find(): Promise<FoundFolder[] | undefined>;
  read(item: FolderItem): Promise<FolderText[]>;
}

export function desktopFolderFinder(
  g: { __TAURI__?: { core?: { invoke?: Invoke } } } = globalThis as never,
): FolderFinder | undefined {
  const invoke = g.__TAURI__?.core?.invoke;
  if (!invoke) return undefined;
  return {
    async find() {
      try {
        return (await invoke("discover_folders")) as FoundFolder[];
      } catch (e) {
        if (/discover_folders.*not found/i.test(String(e))) return undefined;
        throw e;
      }
    },
    async read(item) {
      const files = (await invoke("read_folder_item", { key: item.key })) as { path: string; text: string }[];
      return files.map((f) => {
        const seen = cutHidden(f.text); // first, so a hidden character can not break up the word "password"
        const text = cutSecrets(seen);
        return { path: f.path, text, cut: text !== seen.trim() };
      });
    },
  };
}
