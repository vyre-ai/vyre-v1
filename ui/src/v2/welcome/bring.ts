// Brings the chosen old chats in, newest first. It goes on after the welcome has left. How far it came is kept on the device, so a page that loads anew or an app that was closed goes on from there.
import { accountKey } from "../../../../client/src/session-import/apps.ts";
import { confirmedSessionInput } from "../../../../client/src/session-import/confirm.ts";
import type { SessionImporter } from "../../../../client/src/session-import/desktop.ts";
import type { SessionSource } from "../../../../client/src/session-import/parse.ts";
import { modifiedAt } from "../../../../client/src/session-import/when.ts";
import { folderBringer } from "./bring-folders.ts";
import type { Looked } from "./bring-folders.ts";
import type { FolderFinder } from "../../../../client/src/session-import/folders.ts";
import type { Call } from "./types.ts";

/** Where the note of how far it came is kept: this person's own, on this device. */
export interface Keep {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
export interface ChatFinder extends Pick<SessionImporter, "discover" | "preview">, Partial<Pick<SessionImporter, "unreadable">> {
  now(): number;
  /** What stands in the project folders beside the chats. Missing where the app can not look there. */
  folders?: FolderFinder | undefined;
  /** Asked when it is needed: before the account there is nobody to keep it for. */
  keep?(): Keep | null;
}
export interface Brought {
  brought: number;
  failed: number;
}
interface Left {
  /** The accounts chosen (accountKey). */
  apps: string[];
  /** The last chat that came in was this old; the ones from here on are still to come. Null: none came in yet. */
  before: number | null;
  /** What the person saw of the instructions and the memory of their folders before they pressed. Null: those stay where they are. */
  looked: Looked | null;
  /** How often it was taken up again. */
  tries: number;
}

/** How many the next page waits for, and how many the person's AI reads the start of. */
export const NEWEST = 80;
const NOTE = "vyre.chats";
/** A chat that is refused every time is not tried at every start for ever. */
const TRIES = 3;

const from = (s: SessionSource): string => accountKey(s.provider, s.account);
const when = (s: SessionSource): number => modifiedAt(s.updatedAt);

function read(keep: Keep | null | undefined): Left | null {
  try {
    const v = JSON.parse(keep?.getItem(NOTE) ?? "null") as Left | null;
    return v && Array.isArray(v.apps) && v.apps.length > 0 && typeof v.tries === "number" ? { ...v, looked: typeof v.looked?.at === "number" && v.looked.files ? v.looked : null } : null;
  } catch {
    return null; // a damaged note is no note
  }
}
function write(keep: Keep | null | undefined, left: Left | null): void {
  try {
    keep?.setItem(NOTE, JSON.stringify(left));
  } catch {
    return; // a full or closed storage: the chats still come in, only not after a restart
  }
}

// The server keeps one copy of a chat however often it is sent, so sending one again is safe.
async function run(finder: ChatFinder, call: Call, todo: readonly SessionSource[], left: Left, ready: (b: Brought) => void): Promise<void> {
  const keep = finder.keep?.();
  const count: Brought = { brought: 0, failed: 0 };
  let last = true;
  write(keep, left);
  const folders = left.looked ? await folderBringer(finder, call, left.looked) : null;
  for (const [i, source] of todo.entries()) {
    if (i === NEWEST) ready({ ...count });
    try {
      const session = await finder.preview(source);
      if (session.messages.length) {
        await call("sessions.import", confirmedSessionInput({ source, session, at: finder.now() }, finder.now()));
        count.brought++;
        await folders?.after(source.sessionKey, session.repo);
      }
      last = true;
      write(keep, { ...left, before: when(source) });
    } catch {
      last = false; // the note stays where it was: when the page is on its way out every call fails, and those chats are still to come
      count.failed++; // one unreadable or refused chat does not stop the others; the next page says how many
    }
  }
  // the instructions are part of what was promised: until they are in, the next start tries again
  if (last && (!folders || (await folders.rest()))) write(keep, null);
  ready({ ...count });
}

const newestFirst = (list: readonly SessionSource[]): SessionSource[] => [...list].sort((a, b) => when(b) - when(a));

/** Starts, and settles when the newest are in (all of them when there are fewer). The rest keep coming. */
export function bring(finder: ChatFinder, call: Call, list: readonly SessionSource[], looked: Looked | null = null): Promise<Brought> {
  return new Promise((ready) => void run(finder, call, newestFirst(list), { apps: [...new Set(list.map(from))], before: null, looked, tries: 0 }, ready));
}

/** The app opened again: what was still to come comes in now. Nothing was under way: nothing is looked for. */
export async function goOnBringing(finder: ChatFinder, call: Call): Promise<Brought | null> {
  const keep = finder.keep?.();
  const left = read(keep);
  if (!left) return null;
  if (left.tries >= TRIES) {
    write(keep, null);
    return null;
  }
  const { apps, before } = left;
  let found: readonly SessionSource[];
  try {
    found = await finder.discover();
  } catch {
    return null; // the note is still there: the next start looks again
  }
  const todo = newestFirst(found).filter((s) => apps.includes(from(s)) && (before === null || when(s) <= before));
  let done: Brought = { brought: 0, failed: 0 };
  await run(finder, call, todo, { ...left, tries: left.tries + 1 }, (b) => { done = b; });
  return done;
}
