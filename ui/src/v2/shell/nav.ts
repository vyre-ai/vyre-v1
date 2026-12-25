// Back and forward (kernel L53). History is a list of things looked at, not window arrangements: an entry is the wall, or one thing.
// An entry is added only when something comes onto the screen that was not there a moment before. Moving between two windows that are both
// on screen adds nothing. Closing adds nothing, unless it leaves the wall showing. A press always does something: an entry that would change
// nothing on screen is stepped over. Pure functions on a plain object, so the rules are tested without a browser.
import type { Target } from "./stage.ts";

export interface Entry {
  wall: boolean;
  /** The window's key, for a window entry. */
  key?: string | undefined;
  /** What opens it again when it was closed. */
  target?: Target | undefined;
  title: string;
}
/** What is on screen now. */
export interface Vis {
  /** The wall is showing (alone, or over the windows). */
  wall: boolean;
  /** Windows that are open (set-aside ones are not). */
  keys: string[];
  /** The window in front, when the wall is not. */
  focus: string | null;
}
export interface Nav {
  list: Entry[];
  i: number;
}
export const MAX = 60;
export const newNav = (): Nav => ({ list: [], i: -1 });

const same = (a: Entry, b: Entry): boolean => (a.wall && b.wall) || (!a.wall && !b.wall && a.key === b.key);

/** Note what is on screen after a change. `was` is what was on screen before it (null for the first look). Returns true when an entry was added. */
export function note(n: Nav, now: Entry, was: Vis | null): boolean {
  const cur = n.list[n.i];
  if (!cur) {
    n.list = [now];
    n.i = 0;
    return true;
  }
  if (same(cur, now)) {
    if (!now.wall) n.list[n.i] = now;
    return false;
  }
  const fresh = now.wall ? !was || !was.wall : !was || was.wall || !was.keys.includes(now.key as string);
  if (!fresh) return false;
  n.list.length = n.i + 1;
  n.list.push(now);
  n.i++;
  if (n.list.length > MAX) {
    n.list.shift();
    n.i--;
  }
  return true;
}

/** A window that only stood in for another one is taken out of the list, so Back never leads to it. */
export function unvisit(n: Nav, key: string): void {
  n.i -= n.list.slice(0, n.i + 1).filter((e) => e.key === key).length;
  n.list = n.list.filter((e) => e.key !== key);
}

/** Whether going to this entry would change what is on screen. */
export function wouldChange(e: Entry, v: Vis): boolean {
  return e.wall ? !v.wall : v.wall || v.focus !== e.key;
}

/** The index a press of back (-1) or forward (+1) goes to, stepping over entries that change nothing; null when there is nowhere to go. */
export function step(n: Nav, dir: -1 | 1, v: Vis): number | null {
  for (let j = n.i + dir; j >= 0 && j < n.list.length; j += dir) if (wouldChange(n.list[j] as Entry, v)) return j;
  return null;
}

/** The last places looked at, newest first, for the list a right click shows. */
export function recent(n: Nav, count = 8): Array<{ index: number; entry: Entry }> {
  const out: Array<{ index: number; entry: Entry }> = [];
  for (let j = n.list.length - 1; j >= 0 && out.length < count; j--) out.push({ index: j, entry: n.list[j] as Entry });
  return out;
}
