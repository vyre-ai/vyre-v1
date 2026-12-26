// Stand-ins for test/app-server-ends.live.test.ts: the app (a process that starts a server and can be killed), and a server an older app left behind.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
export const ENTRY = path.join(REPO, "host/src/daemon/main.ts");

/** The app's own program is node under the name vyred: a link with that name, gone when the test ends. */
const links = fs.mkdtempSync(path.join(os.tmpdir(), "vyred-program-"));
export const PROGRAM = path.join(links, "vyred");
if (process.platform !== "win32") fs.symlinkSync(process.execPath, PROGRAM);
process.once("exit", () => fs.rmSync(links, { recursive: true, force: true }));

/** What the app passes (apps/desktop/src-tauri/src/sidecar.rs launch_args). */
export const appArgs = (entry: string, dir: string): string[] => [
  ...[entry, "--role", "device", "--data-dir", dir],
  ...["--host", "127.0.0.1", "--port", "0"],
];

/** Something in the server that is never closed: an open port and a timer, as the internet gate of an agent's work folder was. */
export const HELD_OPEN = `data:text/javascript,${encodeURIComponent(
  'import net from "node:net"; net.createServer(() => {}).listen(0, "127.0.0.1"); setInterval(() => {}, 1000);',
)}`;

/** A server of an older app: it signed off and closed its files, and never ended. The first SIGTERM does nothing any more. */
const OLD_SERVER =
  'import net from "node:net"; process.once("SIGTERM", () => {}); net.createServer(() => {}).listen(0, "127.0.0.1", () => console.log("old listening on it"));';
export function oldEntry(under: string): string {
  const file = path.join(under, "old app/runtime/host/src/daemon/main.ts");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(under, "old app/runtime/package.json"), '{"type":"module"}');
  fs.writeFileSync(file, OLD_SERVER);
  return file;
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** True when `pid` is gone within `ms`. */
export async function gone(pid: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
}

/** Runs `child` until it says it listens; the text it wrote, or null when it ended first. */
export function listening(child: ChildProcess): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "";
    child.stdout?.on("data", (c: Buffer) => {
      out += c.toString();
      if (/listening on .*\n/.test(out)) resolve(out);
    });
    child.once("exit", () => resolve(null));
  });
}

/** The app: a process of its own that starts a server, tells its number, and stays. Killing it leaves the server without an app. */
export async function app(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ app: ChildProcess; server: number }> {
  const code = `
    const { spawn } = require("node:child_process");
    const own = process.env.TEST_SAY_APP === "1" ? { VYRE_APP_PID: String(process.pid) } : {};
    const s = spawn(${JSON.stringify(PROGRAM)}, ${JSON.stringify(args)}, { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...own } });
    s.stdout.on("data", (c) => { if (String(c).includes("listening on ")) console.log("server " + s.pid + " listening on it"); });
    setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ["-e", code], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ...env },
  });
  const said = await listening(child);
  const pid = Number(/server (\d+)/.exec(said ?? "")?.[1]);
  if (!pid) throw new Error("the server did not start");
  return { app: child, server: pid };
}
