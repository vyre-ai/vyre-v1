// A copy of the Space's databases and keys, made before a release that changes how they are stored opens them for the first time.
// `vyre-server update` already takes a full backup before it switches versions. This is the net for every other way a newer server meets older data: the desktop app, a server started by hand, a data folder
// copied from another machine. It runs at the very start of a boot, before any database is opened, so the files are still exactly what the older release left.
//   <data>/data-format           what the data folder was last opened as: {"format": 2, "at": ms}. A folder that has none and holds a Space is format 1 (every 1.x release)
//   <data>/backups/pre-upgrade-format-1-to-2-<time>/   the database files (with their write-ahead logs) and the key files, mode 0600, and RESTORE.txt
// The format in the marker moves forward only after the server has started cleanly (markDataFormat), so a boot that fails half way is tried again from the same pristine copy, never from a second copy of half-moved data.
// If the copy cannot be made (no room, not writable) the boot stops before it changes anything and says why: the closed choice.
import fs from "node:fs";
import path from "node:path";
import { hasWord, leaveWord, pathsFor } from "./config.ts";
import { readLogMeta } from "./sqlite.ts";

/** Raised when a release changes stored data in a way the release before cannot read. 2 is Vyre 2.0. */
export const DATA_FORMAT = 2;
const MARKER = "data-format";
const DB_FILE = /^(modules|events|space|logs)\.db(-wal|-shm)?$/;
const KEY_FILES = ["seal.key", "vault-filler.key", "admin.token", "records-announced.seq", "records-announce-repair.v1"];

export interface BackupResult {
  /** Format the folder was last opened as; 0 for a folder with no Space in it yet. */
  from: number;
  to: number;
  made: boolean;
  dir?: string;
  files?: number;
  bytes?: number;
  /** Why no copy was made: a new folder, already current, or a copy from an earlier try is kept. */
  why?: string;
  /** A copy was wanted only because a start was cut off, and could not be made: the start goes on, `why` says what was missing. */
  skipped?: true;
}

export class UpgradeBackupError extends Error {
  override readonly name = "UpgradeBackupError";
}

interface Marker {
  format?: unknown;
  /** The event log's head when this release last stopped cleanly. A log that is longer than this at the next start was written by a release that was not this one. */
  cleanHead?: unknown;
  /** The log's head when a start of this release began. Still here at the next start: that one was cut off, and what came into the log since may be its own work or an older release's. */
  opening?: unknown;
  /** The copy this unfinished upgrade made, by folder name. Only in a folder that had a mark already (a rollback, a later format): every further try uses it again. */
  copy?: unknown;
  /** This release left its word in vyred.pid (config.ts leaveWord). Marks of the betas before it have none, and there a missing word says nothing. */
  word?: unknown;
}
function readMarker(root: string): Marker | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, MARKER), "utf8")) as Marker;
  } catch (e) {
    if (!(e instanceof Error && (e as NodeJS.ErrnoException).code === "ENOENT") && !(e instanceof SyntaxError)) throw e;
    return null;
  }
}
/** Whole or not at all: a full disk or a power cut must not leave half a mark, which would read as a folder of an older release. */
function writeMarker(root: string, m: { format: number; at: number; cleanHead?: number; opening?: number; copy?: string; word?: true }): void {
  const next = path.join(root, `${MARKER}.new`);
  fs.writeFileSync(next, JSON.stringify(m), { mode: 0o600 });
  toDisk(next);
  fs.renameSync(next, path.join(root, MARKER));
}
const copyOf = (m: Marker): { copy?: string } => (typeof m.copy === "string" ? { copy: m.copy } : {});
const headOf = (root: string): number => Number(readLogMeta(path.join(root, "events.db"), "head_seq") ?? 0);

/**
 * The format a data folder was last opened as. A folder that has a mark is that format, unless this release stopped cleanly at a log head and the log is longer now: an older release was started on the
 * folder after it (a rollback without the restore) and wrote to it, so it is format 1 again and the next upgrade copies it afresh.
 */
export function readDataFormat(root: string): number {
  const m = readMarker(root);
  if (m && typeof m.format === "number" && Number.isInteger(m.format) && m.format > 0) {
    if (typeof m.cleanHead === "number" && headOf(root) > m.cleanHead) return 1;
    return m.format;
  }
  return fs.existsSync(path.join(root, "modules.db")) || fs.existsSync(path.join(root, "events.db")) ? 1 : 0;
}

/**
 * Written after a clean start (it drops the clean head: this release is running). Never goes backwards on its own. The server already answers people here, so the wait for the disk is not on the main thread:
 * on the first start of a new version it held everybody up for close to a second (27 Dec 2026). Until the disk has it the old mark stays. A mark that changed meanwhile (a stop) is newer and is left alone.
 */
export async function markDataFormat(root: string, now: number, format: number = DATA_FORMAT): Promise<void> {
  leaveWord(pathsFor(root)); // before the mark says it is there
  const have = readDataFormat(root);
  const m = readMarker(root);
  if (have >= format && m && typeof m.cleanHead !== "number" && typeof m.opening !== "number" && typeof m.copy !== "string" && m.word === true) return;
  const next = path.join(root, `${MARKER}.started`); // not the name writeMarker uses: a stop may write its own mark during the wait
  try {
    const file = await fs.promises.open(next, "w", 0o600);
    try {
      await file.writeFile(JSON.stringify({ format: Math.max(have, format), at: now, word: true }));
      await file.sync();
    } finally {
      await file.close();
    }
    // the look and the rename are one step: nothing else runs between them
    if (JSON.stringify(readMarker(root)) === JSON.stringify(m)) fs.renameSync(next, path.join(root, MARKER));
  } finally {
    fs.rmSync(next, { force: true });
  }
}

/**
 * Written before a start opens the databases: from here this release writes to the log itself, so the length it left at its last stop says nothing any more. Without this a start that writes a little and
 * then fails looks like an older release at the next try, and every try copies the whole Space (Larkin, 26 Dec 2026). The length stays as `opening`, for a start that is cut off (backupBeforeUpgrade).
 */
export function markOpening(root: string, now: number): void {
  const m = readMarker(root);
  if (!m || typeof m.format !== "number" || typeof m.cleanHead !== "number") return;
  writeMarker(root, { format: m.format, at: now, opening: m.cleanHead, word: true, ...copyOf(m) });
}

/** Written when this release has stopped and closed its databases, also after a start that failed: the log head it left. */
export function markCleanStop(root: string, now: number): void {
  const m = readMarker(root);
  if (!m || typeof m.format !== "number") return;
  const ours = hasWord(pathsFor(root));
  if (m.word === true && !ours) return; // an older release's work is in here and has no copy yet (no room, and this start failed): the next start has to see that
  const head = headOf(root);
  if (head === 0) return; // the log could not be read: a length of nothing would make the next start take it for an older release's work
  writeMarker(root, { format: m.format, at: now, cleanHead: head, ...(ours ? { word: true } : {}), ...copyOf(m) });
}

// ---- the copy as something a person can see, keep and remove

/** A copy is kept this long, and goes sooner if someone was erased after it was made. */
export const COPY_DAYS = 30;
const COPY_DIR = /^pre-upgrade-format-\d+-to-\d+-[0-9-]+$/;
/** When a copy was made, from the stamp in its name (UTC, YYYYMMDD-HHMMSS): the age is counted from that, never from the folder's modification time, which a copy of the folder or a touch would move. */
export function madeAt(name: string): number | null {
  const m = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(name);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return Number.isFinite(ms) ? ms : null;
}
export interface CopyRow {
  name: string;
  at: number;
  sizeBytes: number;
}
/** The copies on this server (a copy that has been restored from keeps its folder under a new name and is not listed). */
export function listPreUpgradeCopies(root: string): CopyRow[] {
  const dir = path.join(root, "backups");
  const out: CopyRow[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  for (const name of names.filter((n) => COPY_DIR.test(n))) {
    const at = madeAt(name) ?? fs.statSync(path.join(dir, name)).mtimeMs;
    let sizeBytes = 0;
    for (const f of fs.readdirSync(path.join(dir, name))) sizeBytes += fs.statSync(path.join(dir, name, f)).size;
    out.push({ name, at: Math.floor(at), sizeBytes });
  }
  return out.sort((a, b) => b.at - a.at);
}
/** Delete one copy by its folder name; anything that is not the name of a copy is refused. */
export function removePreUpgradeCopy(root: string, name: string): boolean {
  if (!COPY_DIR.test(name)) return false;
  fs.rmSync(path.join(root, "backups", name), { recursive: true, force: true });
  return true;
}
/** Every copy, at once, without holding up the server: for the moment an erase starts, because the copies hold the data the person asked to have erased. Returns the names removed. */
export async function removeAllPreUpgradeCopies(root: string): Promise<string[]> {
  const gone: string[] = [];
  for (const c of listPreUpgradeCopies(root)) {
    await fs.promises.rm(path.join(root, "backups", c.name), { recursive: true, force: true });
    gone.push(c.name);
  }
  return gone;
}
/** Removes the copies older than COPY_DAYS, and those made before the newest erase (a person erased since is still in them). Returns the names removed. */
export function prunePreUpgradeCopies(root: string, now: number, newestErase: number): string[] {
  const gone: string[] = [];
  for (const c of listPreUpgradeCopies(root))
    if (now - c.at > COPY_DAYS * 86_400_000 || c.at < newestErase) {
      removePreUpgradeCopy(root, c.name);
      gone.push(c.name);
    }
  return gone;
}

/** Waits until a file, or the names in a folder, are on the disk itself: a power cut takes what is only in memory. Windows cannot do this for a folder and keeps its names safe by itself. */
function toDisk(p: string, folder = false): void {
  if (folder && process.platform === "win32") return;
  const fd = fs.openSync(p, folder ? "r" : "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const stampOf = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

/**
 * Before the first open of a folder from an older format: copy the databases and keys aside. Safe to call on every boot: it does nothing for a new or current folder, and keeps the first copy of an upgrade
 * that has not finished. Once an upgrade has succeeded, a copy is used again only while this release was the last to have the folder: after work in an older one a new copy is made, also when this release was cut off or lost its power and could not leave the log's length, and when an older backup was put back there. If only the missing word says so, a copy that
 * can not be made never stops the server: it is tried again at every start until one comes up.
 */
export function backupBeforeUpgrade(root: string, now: number, to: number = DATA_FORMAT): BackupResult {
  const from = readDataFormat(root);
  if (from === 0) return { from, to, made: false, why: "a new data folder, nothing to keep" };
  const marker = readMarker(root);
  const paths = pathsFor(root);
  const ours = hasWord(paths);
  const opening = from === to && typeof marker?.opening === "number" ? marker.opening : null;
  // the length this release last knew, if it could leave one. Any other length counts, a shorter one too: people who go back put an older backup in place and work on from there
  const known = typeof marker?.cleanHead === "number" ? marker.cleanHead : opening;
  // the word says who had the folder last. A mark of an earlier beta has none, and there a missing word says nothing
  const doubt = from === to && marker?.word === true && !ours && headOf(root) !== known;
  if (from >= to && !doubt) {
    leaveWord(paths);
    return { from, to, made: false, why: "the data is already in this format" };
  }
  const backups = path.join(root, "backups");
  const was = doubt ? 1 : from;
  const prefix = `pre-upgrade-format-${was}-to-${to}-`;
  // a copy that was cut off half way (the power went) is worth nothing and holds the room this one needs: it goes before the room is counted
  if (fs.existsSync(backups) && fs.statSync(backups).isDirectory())
    for (const n of fs.readdirSync(backups)) if (n.startsWith(prefix) && n.endsWith(".partial")) fs.rmSync(path.join(backups, n), { recursive: true, force: true });
  // a copy from a try that never finished is the pristine one and is used again: any there is when the folder has no mark, the one the mark names when it has. A folder an older release has written to since
  // is a new upgrade and gets a new copy. Not so before the first upgrade succeeded once (no mark): a server that updates itself every night and fails would fill its disk with copies
  const wroteSince = marker !== null && typeof marker.cleanHead === "number" && headOf(root) > marker.cleanHead;
  const existing =
    (marker === null || ours) && !wroteSince && fs.existsSync(backups) && fs.statSync(backups).isDirectory()
      ? fs.readdirSync(backups).filter((n) => n.startsWith(prefix) && !n.endsWith(".partial") && (marker === null || n === marker.copy))
      : [];
  if (existing.length > 0)
    return { from, to, made: false, dir: path.join(backups, existing[0]!), why: "the copy from the first try of this upgrade is kept" };

  const names = fs.readdirSync(root).filter((n) => DB_FILE.test(n) || KEY_FILES.includes(n));
  let bytes = 0;
  for (const n of names) bytes += fs.statSync(path.join(root, n)).size;
  const dir = path.join(backups, `${prefix}${stampOf(now)}`);
  const partial = `${dir}.partial`;
  try {
    fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
    const free = fs.statfsSync(backups);
    const room = Number(free.bavail) * Number(free.bsize);
    if (room < bytes * 1.2 + 64 * 1024 * 1024)
      throw new UpgradeBackupError(
        `there is not enough room to keep a copy first (${Math.ceil(bytes / 1048576)} MB needed, ${Math.floor(room / 1048576)} MB free in ${backups}). Free some room and start again. Nothing was changed.`,
      );
    fs.rmSync(partial, { recursive: true, force: true });
    fs.mkdirSync(partial, { mode: 0o700 });
    for (const n of names) {
      const to2 = path.join(partial, n);
      fs.copyFileSync(path.join(root, n), to2);
      fs.chmodSync(to2, 0o600);
      if (fs.statSync(to2).size !== fs.statSync(path.join(root, n)).size)
        throw new UpgradeBackupError(`the copy of ${n} is not the same size as the original. Nothing was changed.`);
    }
    fs.writeFileSync(
      path.join(partial, "RESTORE.txt"),
      [
        doubt || wroteSince
          ? `A copy of this Space's data made before a newer release opened it again (data format ${was} to ${to}). The newer release had already been started on this data before.`
          : `A copy of this Space's data made before it was first opened by a newer release (data format ${was} to ${to}).`,
        "To go back to the older release: stop the server, delete every file ending in .db, .db-wal or .db-shm from the data folder, delete the file named data-format, copy the files of this folder into it, start the older release.",
        "Then delete this whole folder, so no second copy of the data and its keys is left on the disk. The next upgrade makes a new copy of what people write in the older release.",
        "Anything people wrote after the newer release started is not in this copy.",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    // the good name comes last: a name that is on the disk before what it names would be an empty copy that the next start trusts
    for (const n of [...names, "RESTORE.txt"]) toDisk(path.join(partial, n));
    toDisk(partial, true);
    fs.renameSync(partial, dir);
    toDisk(backups, true);
    toDisk(root, true);
    if (marker !== null) writeMarker(root, { format: from, at: now, copy: path.basename(dir), ...(opening !== null ? { opening } : {}), ...(doubt ? { word: true } : {}) });
    leaveWord(paths);
  } catch (e) {
    fs.rmSync(partial, { recursive: true, force: true });
    if (doubt) return { from, to, made: false, skipped: true, why: e instanceof Error ? e.message : String(e) };
    if (e instanceof UpgradeBackupError) throw e;
    throw new UpgradeBackupError(`a copy of the data could not be made before the upgrade (${e instanceof Error ? e.message : String(e)}). Nothing was changed.`);
  }
  return { from, to, made: true, dir, files: names.length, bytes };
}
