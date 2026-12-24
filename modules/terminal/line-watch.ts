// A line an agent waits for in a running command (DESIGN-engine-2 part 5): terminal.run with `untilLine` arms a watch for the length of the command, and the host looks at the tab's own scrollback
// every few seconds. The first time a line with those words has appeared after the command began, the watch ends and the module says so with one event, terminal.line_matched. The event names the
// terminal and the Run and carries none of the output (events about a terminal never do): whoever waited reads the line with terminal_read or terminal_log_read, which scrub it.
//   position   a watch remembers where in the scrollback it has looked (the host's own line cursor, counted from the first line, which scrolling never moves), and reads only what came after: a
//              match is never missed because old lines scrolled out, and a line that was on the screen before the command began is never one
//   the echo   the line the shell echoes when the command is typed holds the command's own words, which may be the words waited for: a line that holds the whole command is not looked at
//   a call     a watch belongs to one command (the Run and the command's own row), so two background commands in one Run do not replace each other
//   a restart  a watch belongs to the process that armed it: after a restart the command it watched is no longer tracked, and its row is dropped
//   access     a watch ends, saying so, when the terminal is closed (which the access sweep does for a person who lost the use of it) or when its armer leaves the Space
// Cost, known: this is a poll by the host, one read of a terminal's new lines per armed watch every WATCH_EVERY_MS (12 a minute per watch), and one cheap query when none is armed, in which
// case it does nothing else. It scales with armed watches, not with agents or turns. No model is asked anything while the watch looks; a wait on the event costs nothing until it happens.
import { mintId } from "../../lib/ids.ts";
import type { Db } from "./projections.ts";

export const WATCH_EVERY_MS = 5_000;
export const WATCH_KEEP_MS = 24 * 60 * 60_000;
export const NEEDLE_MAX = 200;
/** What one read after the cursor may bring: the newest lines, so a very noisy terminal costs a bounded read. */
export const WATCH_READ_LINES = 2_000;
/** This process: a watch armed by another one is a command nobody tracks any more. */
export const BOOT = mintId("b");

export const LINE_WATCH_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS terminal_line_watches (
    watch_id TEXT PRIMARY KEY,
    terminal_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    armer TEXT NOT NULL,
    needle TEXT NOT NULL,
    skip TEXT NOT NULL,
    after INTEGER NOT NULL,
    boot TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS terminal_line_watches_run ON terminal_line_watches (run_id)",
];

const lower = (s: string): string => s.toLocaleLowerCase();

/** How many lines of the text hold the words, without regard to case. */
export function countLines(text: string, needle: string): number {
  const n = lower(needle);
  if (n === "") return 0;
  let c = 0;
  for (const l of text.split("\n")) if (lower(l).includes(n)) c += 1;
  return c;
}

/** Whether some line of the text holds the words and is not the echo of the command that was typed (a line that holds the whole command). */
export function hasMatch(text: string, needle: string, command: string): boolean {
  const n = lower(needle);
  const c = lower(command.trim());
  if (n === "") return false;
  for (const l of text.split("\n")) {
    const line = lower(l);
    if (!line.includes(n)) continue;
    if (c !== "" && line.includes(c)) continue;
    return true;
  }
  return false;
}

export function ensureLineWatches(db: Db): void {
  try {
    db.all("SELECT watch_id, armer, skip, after, boot FROM terminal_line_watches WHERE run_id = ?", "probe");
  } catch {
    try {
      db.run("DROP TABLE IF EXISTS terminal_line_watches"); // a table of an earlier shape holds no watch worth keeping
    } catch { // standard-ok: dropping a table that may not exist is best effort; the schema is made next
      /* it did not exist */
    }
    for (const stmt of LINE_WATCH_SCHEMA) db.run(stmt);
  }
}

/** Arm a watch for one command of this Run on this terminal. `after` is the terminal's cursor before the command was typed. */
export function armLineWatch(
  db: Db,
  w: { watchId: string; terminalId: string; runId: string; armer: string; needle: string; command: string; after: number; now: number },
): void {
  ensureLineWatches(db);
  db.run(
    "INSERT OR REPLACE INTO terminal_line_watches (watch_id, terminal_id, run_id, armer, needle, skip, after, boot, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    w.watchId,
    w.terminalId,
    w.runId,
    w.armer,
    w.needle.slice(0, NEEDLE_MAX),
    w.command.slice(0, 4_000),
    Math.trunc(w.after),
    BOOT,
    w.now,
    w.now + WATCH_KEEP_MS,
  );
}

/** The command ended (or was stopped): its watch is over. */
export function disarmLineWatch(db: Db, watchId: string): void {
  ensureLineWatches(db);
  db.run("DELETE FROM terminal_line_watches WHERE watch_id = ?", watchId);
}

/** A person left the Space: what they armed is over. Returns how many. */
export function dropWatchesOf(db: Db, armer: string): number {
  ensureLineWatches(db);
  return db.run("DELETE FROM terminal_line_watches WHERE armer = ?", armer).changes;
}

interface Row {
  watch_id: string;
  terminal_id: string;
  run_id: string;
  armer: string;
  needle: string;
  skip: string;
  after: number;
  boot: string;
  expires_at: number;
}

export type Ending = { watchId: string; terminalId: string; runId: string; matched: boolean; why?: "closed" };

/**
 * One pass over the open watches. `read` gives the terminal's lines after a cursor, scrubbed, and the cursor to ask from next time (null when it cannot be read: tried again next pass).
 * `usable` says whether the terminal is still there to be watched (open). A watch whose words have appeared after its cursor is ended as matched; one whose terminal is gone is ended with
 * that said; one from another process, or past its day, is dropped. Returns how many were ended.
 */
export async function sweepLineWatches(
  db: Db,
  now: number,
  read: (terminalId: string, after: number) => Promise<{ text: string; next: number } | null>,
  ended: (e: Ending) => void,
  usable: (terminalId: string) => boolean = () => true,
): Promise<number> {
  ensureLineWatches(db);
  const rows = db.all(
    "SELECT watch_id, terminal_id, run_id, armer, needle, skip, after, boot, expires_at FROM terminal_line_watches ORDER BY created_at LIMIT 200",
  ) as Row[];
  let n = 0;
  const reads = new Map<string, Promise<{ text: string; next: number } | null>>();
  for (const r of rows) {
    if (r.boot !== BOOT || r.expires_at <= now) {
      db.run("DELETE FROM terminal_line_watches WHERE watch_id = ?", r.watch_id);
      continue;
    }
    if (!usable(r.terminal_id)) {
      db.run("DELETE FROM terminal_line_watches WHERE watch_id = ?", r.watch_id);
      ended({ watchId: r.watch_id, terminalId: r.terminal_id, runId: r.run_id, matched: false, why: "closed" });
      n += 1;
      continue;
    }
    const k = `${r.terminal_id}|${r.after}`;
    if (!reads.has(k)) reads.set(k, read(r.terminal_id, r.after).catch(() => null));
    const got = await reads.get(k)!;
    if (got === null) continue;
    if (hasMatch(got.text, r.needle, r.skip)) {
      db.run("DELETE FROM terminal_line_watches WHERE watch_id = ?", r.watch_id);
      ended({ watchId: r.watch_id, terminalId: r.terminal_id, runId: r.run_id, matched: true });
      n += 1;
    } else if (got.next > r.after) db.run("UPDATE terminal_line_watches SET after = ? WHERE watch_id = ?", Math.trunc(got.next), r.watch_id);
  }
  return n;
}
