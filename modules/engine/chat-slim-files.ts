// Make Claude's own copy of a chat small once the chat has rested a day (chat-slim.ts says what goes). The agent can write in this home, so every folder is held open and no link is followed, as in
// keep-sessions.ts. A file is read and written a piece at a time (one was 1 GB), written beside itself and moved into place only if nobody touched it meanwhile.
import fs from "node:fs";
import { once } from "node:events";
import { slimLine } from "./chat-slim.ts";

const DAY_MS = 24 * 3600 * 1000;
/** A chat is at rest when its file has not changed for this long. A running chat writes far more often than that. */
export const REST_MS = DAY_MS;
const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
const DEEPEST = 6;
const TMP = ".vyre-slim";

/** What a run did, in bytes of the files it looked at. */
export type Slimmed = { files: number; before: number; after: number };

const busy = new Map<string, Promise<Slimmed>>();
const done = new Map<string, number>();

function hold(at: string): number | undefined {
  try {
    return fs.openSync(at, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK);
  } catch (e) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes((e as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw e;
  }
}

/** Lines end at "\n" only. readline also ends one at U+2028 and U+2029, which a saved message may hold as they are. */
async function* linesOf(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let parts: string[] = [];
  for await (const chunk of chunks) {
    let from = 0;
    for (let nl = chunk.indexOf("\n"); nl >= 0; nl = chunk.indexOf("\n", from)) {
      parts.push(chunk.slice(from, nl));
      yield parts.join("");
      parts = [];
      from = nl + 1;
    }
    if (from < chunk.length) parts.push(chunk.slice(from));
  }
  if (parts.length) yield parts.join("");
}

/** One file of a held folder. The agent may swap the new file for a link at any moment, so it is changed only through its open handle, never by its name. */
async function slimFile(held: string, name: string, now: number, keepDays: number, sum: Slimmed): Promise<void> {
  const at = `${held}/${name}`;
  const fd = fs.openSync(at, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  const tmp = `${at}${TMP}`;
  let outFd: number | undefined;
  let made = false;
  try {
    const was = fs.fstatSync(fd);
    // a second name for a file is not ours to rewrite
    if (!was.isFile() || was.nlink > 1 || now - was.mtimeMs < REST_MS) return;
    fs.rmSync(tmp, { force: true });
    outFd = fs.openSync(tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, was.mode & 0o777);
    made = true;
    const out = fs.createWriteStream("", { fd: outFd, autoClose: false });
    let changed = false;
    for await (const line of linesOf(fs.createReadStream("", { fd, autoClose: false, encoding: "utf8" }))) {
      const next = line === "" ? line : slimLine(line, now, keepDays);
      if (next !== line) changed = true;
      if (next !== null && !out.write(next + "\n")) await once(out, "drain");
    }
    out.end();
    await once(out, "finish");
    const is = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!changed || !is || is.ino !== was.ino || is.size !== was.size || is.mtimeMs !== was.mtimeMs) {
      sum.files++;
      sum.before += was.size;
      sum.after += was.size;
      return;
    }
    // the engine's own user keeps the file; only a server running as that user or as root can say so
    const mine = fs.fstatSync(outFd);
    if (mine.uid !== was.uid || mine.gid !== was.gid) fs.fchownSync(outFd, was.uid, was.gid);
    fs.fchmodSync(outFd, was.mode & 0o777);
    // the age stays: the clean-up of chats that are gone goes by it
    fs.futimesSync(outFd, was.atime, was.mtime);
    const after = mine.size;
    // something else under that name is not what was written
    const named = fs.lstatSync(tmp, { throwIfNoEntry: false });
    if (!named || named.ino !== mine.ino || named.dev !== mine.dev) return;
    fs.renameSync(tmp, at);
    made = false;
    sum.files++;
    sum.before += was.size;
    sum.after += after;
  } finally {
    if (made) fs.rmSync(tmp, { force: true });
    if (outFd !== undefined) fs.closeSync(outFd);
    fs.closeSync(fd);
  }
}

async function walk(held: string, now: number, keepDays: number, sum: Slimmed, depth: number, log?: (line: string) => void): Promise<void> {
  for (const name of fs.readdirSync(held)) {
    const at = `${held}/${name}`;
    const s = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!s) continue;
    try {
      if (s.isDirectory() && depth < DEEPEST) {
        const fd = hold(at);
        if (fd === undefined) continue;
        try {
          await walk(`/proc/self/fd/${fd}`, now, keepDays, sum, depth + 1, log);
        } finally {
          fs.closeSync(fd);
        }
      } else if (s.isFile() && name.endsWith(".jsonl")) await slimFile(held, name, now, keepDays, sum);
    } catch (e) {
      // one file that can not be done is left as it is; the others are still done
      log?.(`an old chat could not be made smaller: ${(e as NodeJS.ErrnoException).code ?? "unknown"}`);
    }
  }
}

/**
 * Make the resting chats of this engine home small, once a day. Only on Linux, as the clean-up is. Never throws. It runs beside the chats: a file that changes while it is read is left
 * as it was, and the move into place is one step, so a chat that starts meanwhile reads the old file or the new one.
 */
export function slimRestingSessions(home: string, now: number, keepDays: number, log?: (line: string) => void): Promise<Slimmed> {
  const running = busy.get(home);
  if (running) return running;
  const sum: Slimmed = { files: 0, before: 0, after: 0 };
  if (process.platform !== "linux" || now - (done.get(home) ?? Number.NEGATIVE_INFINITY) < DAY_MS) return Promise.resolve(sum);
  const run = (async () => {
    const fds: number[] = [];
    try {
      let at = home;
      for (const part of ["", "/.claude", "/projects"]) {
        const fd = hold(part === "" ? at : `${at}${part}`);
        if (fd === undefined) return sum;
        fds.push(fd);
        at = `/proc/self/fd/${fd}`;
      }
      await walk(at, now, keepDays, sum, 0, log);
      done.set(home, now);
    } catch (e) {
      log?.(`old chats could not be made smaller: ${(e as NodeJS.ErrnoException).code ?? "unknown"}`);
    } finally {
      for (const fd of fds) fs.closeSync(fd);
    }
    return sum;
  })().finally(() => busy.delete(home));
  busy.set(home, run);
  return run;
}

/** For tests: as after a restart. */
export function forgetSlimmed(): void {
  done.clear();
}
