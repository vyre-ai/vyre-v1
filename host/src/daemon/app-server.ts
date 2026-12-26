// A server the desktop app started ends with that app (25 Dec 2026: two old ones were found on a Mac, one eight days old, on the data folder of the new one).
// The app names itself in VYRE_APP_PID (apps/desktop/src-tauri/src/sidecar.rs). With it, the server stops when the app is gone, and first ends what an earlier app left on the same data folder.
// A server nobody named an app for (a server install, `vyre server start`, a test) does neither.
import { execFile } from "node:child_process";
import { realClock } from "../../../kernel/src/clock/index.ts";

const LOOK_MS = 1_000;
/** How long a server that was left behind has to close its files before it is ended for good. */
const END_MS = 5_000;
const STEP_MS = 50;

/** The app's process number, once: it is taken out of the environment, so nothing this server starts believes the app started it too. */
export function takeAppPid(env: NodeJS.ProcessEnv = process.env): number | null {
  const pid = Number(env["VYRE_APP_PID"]);
  delete env["VYRE_APP_PID"];
  return Number.isInteger(pid) && pid > 1 ? pid : null;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Resolves when the app is gone. On macOS and Linux a process gets another parent then, which holds even when the app's number is used again; Windows keeps the old number, so there the app itself is looked for. */
export function appGone(app: number): Promise<void> {
  const here = (): boolean => (process.platform === "win32" ? alive(app) : process.ppid === app);
  return new Promise((resolve) => {
    const timer = realClock.setEvery(LOOK_MS, () => {
      if (here()) return;
      timer.cancel();
      resolve();
    });
    timer.unref?.();
  });
}

/** What stands before the data folder when the program itself is the server: the app's own program, the entry file, the role. A second path before "vyred" (`/bin/echo /Applications/...`, also after a quote mark or "=") means another program that only mentions a server. */
const STARTED = /^\/(?:(?![ '"=]\/).)*\/vyred \/(?:(?![ '"=]\/).)*\/host\/src\/daemon\/main\.ts --role \S+$/;

/** The name the system itself keeps for a running server, whatever its words are: "vyred" for the app's program, else Node's own ("MainThread" on Linux, "node" on a Mac through a link). A shell never has one of these. */
const NAMES = new Set(["vyred", "node", "MainThread"]);

/** From a list of "number parent name command" lines: the servers an app started on exactly this data folder, and whose app is gone. */
export function leftBehind(list: string, dataDir: string, self: number): number[] {
  const all = list.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), parent: Number(m[2]), name: m[3]!, command: m[4]! }] : [];
  });
  // a process whose parent ended is handed to the first process, or on some Linux desktops to the person's own systemd
  const adopters = new Set([1, ...all.filter((p) => /^\S*systemd --user\b/.test(p.command)).map((p) => p.pid)]);
  const folder = ` --data-dir ${dataDir} --host 127.0.0.1 --port `;
  return all
    .filter(
      (p) =>
        p.pid !== self &&
        adopters.has(p.parent) &&
        NAMES.has(p.name) &&
        // the words the app passes, in its order: the one after the folder closes its name, so "vyred" is not "vyred two"
        p.command.includes(folder) &&
        STARTED.test(p.command.slice(0, p.command.indexOf(folder))),
    )
    .map((p) => p.pid);
}

const processes = (): Promise<string> =>
  new Promise((resolve, reject) => {
    // an app on a Mac gets no language from the system, and without one it knows the list writes "é" as "M-CM-)"; older Macs do not know C.UTF-8, and a small Linux may know only that
    const env = { ...process.env, LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8" };
    execFile("ps", ["xww", "-o", "pid=,ppid=,ucomm=,command="], { maxBuffer: 32 * 1024 * 1024, env }, (e, out) =>
      e ? reject(e) : resolve(out),
    );
  });

const send = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(pid, signal);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e; // ESRCH: it ended by itself meanwhile
  }
};

/** Ends the servers an earlier app left on this data folder: asked first, and after END_MS ended for good. Not on Windows, where a list of processes with their words takes seconds to make. */
export async function endLeftBehind(dataDir: string, log: (line: string) => void): Promise<void> {
  if (process.platform === "win32") return;
  try {
    const found = leftBehind(await processes(), dataDir, process.pid);
    if (!found.length) return;
    for (const pid of found) send(pid, "SIGTERM");
    for (let waited = 0; waited < END_MS && found.some(alive); waited += STEP_MS)
      await realClock.sleep(STEP_MS);
    // looked up again: a number that was let go meanwhile may belong to another program now
    const stuck = found.some(alive) ? leftBehind(await processes(), dataDir, process.pid) : [];
    for (const pid of stuck.filter((p) => found.includes(p))) send(pid, "SIGKILL");
    for (let waited = 0; waited < END_MS && stuck.some(alive); waited += STEP_MS)
      await realClock.sleep(STEP_MS);
    log(`ended ${found.length} server(s) an earlier app left on this data folder (${stuck.length} did not end when asked)`);
  } catch (e) {
    log(`could not look for servers an earlier app left: ${e instanceof Error ? e.message : String(e)}`);
  }
}
