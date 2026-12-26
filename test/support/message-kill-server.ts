// Starts the server under test in a process of its own, so a test can kill it (message-kill-hold.ts is that process). For the *.killed.live tests.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Daemon } from "../../host/src/daemon/daemon.ts";

const HOLDER = fileURLToPath(new URL("./message-kill-hold.ts", import.meta.url));
const POINT = new URL("./message-kill-point.ts", import.meta.url).href;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface Held {
  child: ChildProcess;
  d: Daemon;
  /** The signal that ended it. */
  gone: Promise<string | null>;
}

/** `turnMs`: an answer takes up to this long, so a kill can land in the middle of one. */
export function hold(dir: string, opts: { turnMs?: number } = {}): Promise<Held> {
  const child = spawn(process.execPath, ["--experimental-strip-types", "--import", POINT, HOLDER, "--data-dir", dir], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, VYRE_KILL_DIR: dir, VYRE_HOLD_TURN_MS: String(opts.turnMs ?? 0) },
  });
  const gone = new Promise<string | null>((r) => child.once("exit", (_code, signal) => r(signal)));
  return new Promise((resolve, reject) => {
    let out = "",
      err = "";
    const timer = setTimeout(
      () => (child.kill("SIGKILL"), reject(new Error(`the server did not start\n${err.slice(-2000)}`))),
      60_000,
    );
    child.stderr?.on("data", (c: Buffer) => (err += c.toString()));
    child.stdout?.on("data", (c: Buffer) => {
      out += c.toString();
      const [, url, token] = /listening (\S+) (\S+)\n/.exec(out) ?? [];
      if (!url) return;
      clearTimeout(timer);
      resolve({
        child,
        gone,
        d: { url, token, sink: { flush() {} }, paths: { logs: path.join(dir, "logs.db") } } as never,
      });
    });
    void gone.then((signal) => (clearTimeout(timer), reject(new Error(`the server ended (${signal})\n${err.slice(-2000)}`))));
  });
}
