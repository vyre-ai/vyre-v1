// On Linux a wall closes only what is there. A file this computer runs by itself (self-run.ts) that is not there yet can so be made by an engine, and an empty one can not be put in its place: it would
// change how the person's terminal or git works. So while an engine runs, and once more when everything it started has ended, what appeared is given another name in the same folder, where nothing runs it,
// and the person is told. The list of what to look at is written in Vyre's data folder first, which is closed to engines, so what a stopped server left is found when it starts again.
import fs from "node:fs";
import path from "node:path";
import { realClock } from "../../kernel/src/clock/index.ts";
import type { EngineAccess } from "./engine-access.ts";
import { closedOf, placesOf } from "./self-run.ts";

const O_PATH = 0o10000000;
const FOLDER = O_PATH | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
const EVERY_MS = 1000;
/** After the engine's end: whatever it started is killed with it, and this is long enough for that. */
const AFTER_MS = 2000;
/** Sign-ins kept in one file. */
const SIGNIN_FILES = new Set([".netrc", ".git-credentials"]);

export interface Aside {
  path: string;
  /** Its new name, or null when it could not be moved. */
  now: string | null;
  /** Nothing was moved: a closed file was replaced from outside the wall, and from then on the engine could write in it. */
  changed?: true;
  /** Nothing was moved: a folder with more to close in it than a wall can hold, so it is read only as a whole (wall-size.ts). */
  full?: true;
}
/** Whose run it was. */
export interface RunOf {
  person: string;
  threadId: string;
  agent?: string;
}
/** What was at a place when the run started: nothing, something the wall closed, or a link that says this. */
interface Spot {
  path: string;
  was: "nothing" | "closed" | { link: string };
  /** Which file the wall closed. Linux lets go of a closed file when somebody outside the wall puts another in its place (an editor, `git config`). */
  id?: string;
  /** Set when that happened: how the file was when it was last said to the person. */
  open?: string;
}
interface Run {
  of: RunOf | null;
  spots: Spot[];
  /** Empty folders made so that they could be closed. */
  made: string[];
}

const code = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "";

/** What is there: nothing, a link and what it says, or something else. Null when it can not be seen from here. */
function at(p: string): "nothing" | "something" | { link: string } | null {
  try {
    return fs.lstatSync(p).isSymbolicLink() ? { link: fs.readlinkSync(p) } : "something";
  } catch (e) {
    return code(e) === "ENOENT" || code(e) === "ENOTDIR" ? "nothing" : null;
  }
}

/** Which file it is, and how it is now. The time it was made is part of it: a number is given again when a file is deleted. */
function stamp(p: string): { id: string; now: string } | null {
  const s = fs.lstatSync(p, { bigint: true, throwIfNoEntry: false });
  if (s === undefined) return null;
  const id = `${s.dev}:${s.ino}:${s.birthtimeNs}`;
  return { id, now: `${id}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` };
}

/** Is a closed file still the one the wall closed? An engine can not replace it itself, so the first time is always somebody outside, and what came after can be the engine: that is said once more at the end. */
function lostHold(s: Spot, last: boolean): boolean {
  const is = stamp(s.path);
  if (is === null) return false;
  s.id ??= is.id;
  if (s.open === undefined ? is.id === s.id : !last || is.now === s.open) return false;
  s.open = is.now;
  return true;
}

/** Do it in a folder that is held open; an engine may have taken the rights on its folder away, then they are given back first. */
function inFolder<T>(fd: number, run: (dir: string) => T): T {
  const dir = `/proc/self/fd/${fd}`;
  try {
    return run(dir);
  } catch (e) {
    if (code(e) !== "EACCES") throw e;
    fs.chmodSync(dir, fs.statSync(dir).mode | 0o700);
    return run(dir);
  }
}

/** Give what is at `p` another name. Each folder on the way is opened by itself and never through a link, because an engine can lay one at any moment: a link on the way is itself what appeared. */
function moveAway(p: string, back?: string): Aside | null {
  const parts = p.split("/").filter(Boolean);
  let fd = fs.openSync("/", FOLDER);
  let folder = "/";
  try {
    for (;;) {
      const name = parts.shift()!;
      const kind = inFolder(fd, (d) => {
        const s = fs.lstatSync(path.posix.join(d, name), { throwIfNoEntry: false });
        return s === undefined ? "nothing" : s.isSymbolicLink() ? "link" : s.isDirectory() ? "folder" : "file";
      });
      if (kind === "nothing" || (kind === "file" && parts.length > 0)) return null;
      if (kind === "link" || parts.length === 0) {
        const other = `${name}.set-aside-${globalThis.crypto.randomUUID().slice(0, 8)}`;
        inFolder(fd, (d) => fs.renameSync(path.posix.join(d, name), path.posix.join(d, other)));
        if (back !== undefined && parts.length === 0) inFolder(fd, (d) => fs.symlinkSync(back, path.posix.join(d, name)));
        return { path: path.posix.join(folder, name), now: path.posix.join(folder, other) };
      }
      const next = inFolder(fd, (d) => fs.openSync(path.posix.join(d, name), FOLDER));
      fs.closeSync(fd);
      fd = next;
      folder = path.posix.join(folder, name);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Look at every place once. `changed` when the list itself is different now, `last` when the engine has ended. */
function look(run: Run, last: boolean): { asides: Aside[]; changed: boolean } {
  const asides: Aside[] = [];
  let changed = false;
  for (const s of run.spots) {
    const is = at(s.path);
    if (is === "nothing") {
      // taken away: a wall holds nothing there any more, so from now on nothing may appear
      if (s.was !== "nothing") changed = true;
      s.was = "nothing";
      continue;
    }
    const link = typeof s.was === "object" ? s.was.link : undefined;
    if (s.was === "closed") {
      if (is === null || !lostHold(s, last)) continue;
      changed = true;
      asides.push({ path: s.path, now: s.path, changed: true });
      continue;
    }
    if (is !== null && typeof is === "object" && is.link === link) continue;
    try {
      const a = moveAway(s.path, link);
      if (a) asides.push(a);
    } catch {
      asides.push({ path: s.path, now: null }); // said to the person, and tried again at the next look
    }
  }
  return { asides, changed };
}

const listFolder = (dataDir: string): string => path.join(dataDir, "self-run");

function write(file: string, run: Run): void {
  const fd = fs.openSync(`${file}.new`, "w", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(run));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(`${file}.new`, file);
}

/** The runs of this process, by their list. */
const live = new Map<string, () => void>();
/** Folders made for runs that ended while another one still needed them closed. */
const toRemove = new Set<string>();

function removeMade(made: readonly string[]): void {
  for (const d of made) toRemove.add(d);
  if (live.size > 0) return;
  for (const d of [...toRemove].sort((a, b) => b.length - a.length)) {
    try {
      fs.rmdirSync(d);
    } catch { // standard-ok: not empty, the person signed in meanwhile, and it stays
    }
  }
  toRemove.clear();
}

export type Tell = (of: RunOf | null, asides: Aside[]) => void;

/** What runs left that a stopped server did not see the end of. Before the first turn, and before each next one. */
export function settleLeft(dataDir: string, tell: Tell): void {
  const dir = listFolder(dataDir);
  if (process.platform !== "linux" || !fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (!name.endsWith(".json") || live.has(file)) continue;
    const run = JSON.parse(fs.readFileSync(file, "utf8")) as Run;
    const { asides } = look(run, true);
    if (asides.length > 0) tell(run.of, asides);
    if (asides.some((a) => a.now === null)) continue;
    removeMade(run.made);
    fs.rmSync(file);
  }
}

/** Links that lead from a closed place into the folders engines work in: a trap for a sign-in or a start file of later. */
function clearTraps(a: EngineAccess, dataDir: string): Aside[] {
  const tops = a.reopen.filter((r) => r.startsWith(`${dataDir}/`)).map((r) => path.posix.join(dataDir, r.slice(dataDir.length + 1).split("/")[0]!));
  const { rw, stops } = closedOf(a);
  const asides: Aside[] = [];
  for (const p of [...a.deny, ...a.keep.map((k) => k.path)])
    for (let i = 0; i < 10; i++) {
      const to = placesOf(p, stops);
      const link = to.links.at(-1);
      if (link === undefined || !tops.some((t) => to.real === t || to.real.startsWith(`${t}/`)) || !rw.some((r) => link.startsWith(`${r}/`))) break;
      const moved = moveAway(link);
      if (moved) asides.push(moved);
    }
  return asides;
}

/** Make the places of sign-ins that are not there, so that the wall can close them. */
function makePlaces(deny: readonly string[], rw: readonly string[]): string[] {
  const made: string[] = [];
  for (const d of deny) {
    if (fs.existsSync(d) || !rw.some((r) => d.startsWith(`${r}/`) && fs.existsSync(r))) continue;
    const file = SIGNIN_FILES.has(path.posix.basename(d));
    const folder = file ? path.posix.dirname(d) : d;
    const first = fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (first !== undefined) for (let p = folder; p.length >= first.length; p = path.posix.dirname(p)) made.push(p);
    // an empty file stays: a program of the person may write in it at any moment, and taking it away could take a sign-in with it
    if (file) fs.closeSync(fs.openSync(d, "wx", 0o600));
  }
  return made;
}

/** Look after one run, from before its wall is built until its process has ended. Throws when the list can not be written: then the run must not start. */
export function lookAfter(o: { access: EngineAccess; dataDir: string; of: RunOf | null; tell: Tell }): { end(): void } {
  if (process.platform !== "linux" || o.access.where !== "own") return { end: () => undefined };
  // what a run that still goes on made a moment ago must not count as the person's
  for (const again of live.values()) again();
  settleLeft(o.dataDir, o.tell);
  const traps = clearTraps(o.access, o.dataDir);
  if (traps.length > 0) o.tell(o.of, traps);
  const { rw, deny, keep, links } = closedOf(o.access);
  const spots: Spot[] = keep.filter((k) => !k.rest).map((k) => ({ path: k.path, was: k.make || at(k.path) !== "nothing" ? "closed" : "nothing" }));
  for (const s of spots) {
    const is = s.was === "closed" ? stamp(s.path) : null;
    if (is !== null) s.id = is.id;
  }
  for (const l of links) {
    const is = at(l);
    if (is !== null && typeof is === "object") spots.push({ path: l, was: is });
  }
  const run: Run = { of: o.of, spots, made: makePlaces(deny, rw) };
  const dir = listFolder(o.dataDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${globalThis.crypto.randomUUID()}.json`);
  write(file, run);
  const failed = new Set<string>();
  let unwritten = false;
  const again = (last = false): boolean => {
    const r = look(run, last);
    unwritten ||= r.changed;
    if (unwritten)
      try {
        write(file, run);
        unwritten = false;
      } catch { // standard-ok: a full disk must not stop the server or this look; the older list still names the same places, and the next look writes again
      }
    const news = r.asides.filter((a) => a.now !== null || !failed.has(a.path));
    for (const a of r.asides) if (a.now === null) failed.add(a.path);
    if (news.length > 0) o.tell(o.of, news);
    return !r.asides.some((a) => a.now === null);
  };
  live.set(file, again);
  const timer = realClock.setEvery(EVERY_MS, () => void again()); // standard-ok: it lives and ends with one engine run, it is not a job of the Space
  timer.unref?.();
  let ended = false;
  return {
    end: () => {
      if (ended) return;
      ended = true;
      timer.cancel();
      again();
      const after = realClock.setTimer(AFTER_MS, () => {
        const clean = again(true);
        live.delete(file);
        removeMade(run.made);
        if (clean) fs.rmSync(file, { force: true }); // else the next turn, or the next start, tries again
      });
      after.unref?.();
    },
  };
}
