// Brings the chosen old chats in, newest first. It goes on after the welcome has left. How far it came is kept on the device, so a page that loads anew or an app that was closed goes on from there.
import { accountKey } from "../../../../client/src/session-import/apps.ts";
import { confirmedSessionParts } from "../../../../client/src/session-import/confirm.ts";
import { leftOutLine } from "../../../../client/src/session-import/left-out.ts";
import { sleep } from "../../../../client/src/sleep.ts";
import type { SessionImporter } from "../../../../client/src/session-import/desktop.ts";
import type { SessionSource } from "../../../../client/src/session-import/parse.ts";
import { modifiedAt } from "../../../../client/src/session-import/when.ts";
import { folderBringer } from "./bring-folders.ts";
import type { Looked } from "./bring-folders.ts";
import type { FolderFinder } from "../../../../client/src/session-import/folders.ts";
import type { Call } from "./types.ts";
import { noteLeft, tell } from "../coming.ts";
import type { Coming } from "../coming.ts";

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
  /** Waits before what did not get through is sent again. A timer where nothing else is given; a sleeping computer holds it until it wakes. */
  pause?(ms: number): Promise<void>;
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
  /** How many chats there are to bring, so that a later start counts on from where it was. */
  total?: number;
  /** How often it was taken up again. */
  tries: number;
}

/** How many the next page waits for, and how many the person's AI reads the start of. */
export const NEWEST = 80;
const NOTE = "vyre.chats";
/** A chat that is refused every time is not tried at every start for ever. */
const TRIES = 3;
/** When what did not get through is sent again, while the app stays open: at once for a blink, then after the line has had time to come back. */
const AGAIN = [0, 10_000, 60_000, 300_000];

const from = (s: SessionSource): string => accountKey(s.provider, s.account);
const when = (s: SessionSource): number => modifiedAt(s.updatedAt);
/** What a chat is called to the person when it did not come: its name, else the folder it was had in. */
const named = (s: SessionSource): string => s.title || s.cwd?.split(/[\\/]/).filter(Boolean).pop() || "A chat";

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
  const pause = finder.pause ?? sleep;
  let brought = 0;
  let up = true; // whether the last one sent got through: with the line down the folders are not worth trying
  let total = Math.max(left.total ?? 0, todo.length);
  let got = total - todo.length; // came in at an earlier start
  const show = (state: Coming["state"], missed: readonly SessionSource[] = []): void => {
    if (!total) return tell(null);
    let pressed = false;
    const again = (): void => {
      if (pressed) return;
      pressed = true;
      void run(finder, call, missed, { ...left, before: null, total, tries: 0 }, () => {});
    };
    tell({ total, in: got, state, missed: missed.map(named), again });
  };
  show("running");
  write(keep, { ...left, total });
  const folders = left.looked ? await folderBringer(finder, call, left.looked) : null;
  /** Sends these and answers with the ones that did not get through. One unreadable or refused chat does not stop the others. */
  const send = async (list: readonly SessionSource[], first: boolean): Promise<SessionSource[]> => {
    const missed: SessionSource[] = [];
    for (const [i, source] of list.entries()) {
      if (first && i === NEWEST) ready({ brought, failed: missed.length });
      try {
        const session = await finder.preview(source);
        if (session.messages.length) {
          for (const part of confirmedSessionParts({ source, session, at: finder.now() }, finder.now())) await call("sessions.import", part);
          brought++;
          got++;
          if (session.leftOut?.length) noteLeft(source.sessionKey, leftOutLine(session.title || named(source), session.leftOut));
          await folders?.after(source.sessionKey, session.repo);
        } else total--; // nothing was ever said in it: it is not a chat to wait for
        show("running");
        up = true;
        // the note moves only while everything before it is in: a later start then takes up all that is still missing
        if (first && !missed.length) write(keep, { ...left, total, before: when(source) });
      } catch {
        up = false;
        missed.push(source);
      }
    }
    return missed;
  };
  let missed = await send(todo, true);
  // the instructions are part of what was promised: until they are in, the next start tries again
  let asked = up;
  let settled = !folders || (up && (await folders.rest()));
  const waits = (): boolean => !settled && !!folders?.waits();
  const done = (): void => {
    if (missed.length) return;
    if (settled) write(keep, null);
    // only the instructions are left and they wait for a license code: the note stays however long that takes
    else if (waits()) write(keep, { ...left, total: 0, before: 0, tries: 0 });
  };
  for (const [i, wait] of AGAIN.entries()) {
    if (i === 1) {
      done();
      ready({ brought, failed: missed.length }); // the pages after this one do not wait for a line that is down
    }
    if (!missed.length && (settled || waits())) break;
    if (missed.length && wait) show("waiting", missed);
    await pause(wait);
    if (missed.length && wait) show("running");
    missed = await send(missed, false);
    if (!settled && up && (wait || !asked)) {
      asked = true;
      settled = await folders!.rest();
    }
  }
  done();
  show("ended", missed);
  ready({ brought, failed: missed.length });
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
  return new Promise((ready) => void run(finder, call, todo, { ...left, tries: left.tries + 1 }, ready));
}
