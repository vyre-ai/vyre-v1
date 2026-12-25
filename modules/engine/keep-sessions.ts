// Claude Code keeps its own copy of every chat, and removed those copies when they were 30 days old. A Vyre chat lives longer, so that clean-up is off (agent/src/drivers/cli/hooks-config.ts). What is
// left to do here: the copy of a chat that Vyre no longer has must still go. Only files older than 30 days are looked at, as Claude did, so a chat that is just starting is never touched.
import fs from "node:fs";

const DAY_MS = 24 * 3600 * 1000;
const OLD_MS = 30 * DAY_MS;
/** The folders in `.claude` where Claude names a file or folder after the chat. In `projects` they are one folder deeper, one per work folder. */
const NAMED = ["file-history", "session-env", "tasks", "todos", "debug"];
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
/** When each home was last done, by this process: once a day is enough. */
const done = new Map<string, number>();

const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
/** Deeper than Claude ever goes. A folder an agent made deeper than this stays. */
const DEEPEST = 16;

/**
 * Hold a real folder open while `use` works in it, or answer undefined when it is none or a link. The agent can write in this home, so it could swap a folder for a link between a look and a delete.
 * What `use` gets is the held folder itself (`/proc/self/fd/<n>`), so a name in it is always a name in that folder, wherever it has been moved since.
 */
function within<T>(at: string, use: (held: string) => T): T | undefined {
  let fd: number;
  try {
    fd = fs.openSync(at, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK);
  } catch (e) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes((e as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw e;
  }
  try {
    return use(`/proc/self/fd/${fd}`);
  } finally {
    fs.closeSync(fd);
  }
}

/** Remove one name from a held folder: a file or a link as itself, a folder with what is in it. False when something was left. */
function removeFrom(held: string, name: string, depth = 0): boolean {
  if (depth > DEEPEST) return false;
  const at = `${held}/${name}`;
  const emptied = within(at, (inner) =>
    fs.readdirSync(inner).reduce((all, n) => removeFrom(inner, n, depth + 1) && all, true),
  );
  if (emptied === undefined) fs.unlinkSync(at);
  else if (emptied) fs.rmdirSync(at);
  return emptied ?? true;
}

/**
 * Remove Claude's old copies of the chats that `ids` does not name, in this engine home. Anything without a chat's id in its name stays, and a link is removed as a link, never what it points to.
 * Only on Linux, where a folder can be held as above: elsewhere the old copies stay.
 * `ids` is every chat Vyre would still go on in; when it can not be read, nothing is removed and `log` hears of it. `now` is the kernel clock.
 */
export function removeGoneSessions(
  home: string,
  now: number,
  ids: () => readonly string[],
  log?: (line: string) => void,
): void {
  if (now - (done.get(home) ?? Number.NEGATIVE_INFINITY) < DAY_MS) return;
  try {
    if (process.platform === "linux")
      within(home, (h) =>
        within(`${h}/.claude`, (root) => {
          const keep = new Set(ids());
          const clean = (held: string): void => {
            for (const name of fs.readdirSync(held)) {
              const id = ID.exec(name)?.[0];
              if (id === undefined || keep.has(id)) continue;
              const age = now - (fs.lstatSync(`${held}/${name}`, { throwIfNoEntry: false })?.mtimeMs ?? now);
              if (age > OLD_MS) removeFrom(held, name);
            }
          };
          within(`${root}/projects`, (projects) => {
            for (const p of fs.readdirSync(projects)) within(`${projects}/${p}`, clean);
          });
          for (const folder of NAMED) within(`${root}/${folder}`, clean);
        }),
      );
    done.set(home, now);
  } catch (e) {
    log?.(`old Claude chats could not be removed: ${(e as NodeJS.ErrnoException).code ?? "unknown"}`);
  }
}

/** For tests: as after a restart. */
export function forgetDone(): void {
  done.clear();
}
