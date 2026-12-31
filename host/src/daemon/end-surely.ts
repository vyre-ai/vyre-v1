// A server that could not start must END: whatever restarts it (Docker, systemd, the desktop app) acts only when it is gone, and the next start is what answers people with the way back. process.exit is not
// a promise of that: a release run had a server name its damaged database and still be running 90 s later (ticket 773), and Node has an open deadlock at process shutdown (nodejs/node#54918). Nothing inside a
// process can end it once its own shutdown is stuck, so a second small process stands by. It holds the read end of a pipe from this one: the pipe closing means this process is gone and the helper leaves;
// the time running out with the pipe still open means it is stuck and the helper kills it. The pipe, not the process number, is what says who is meant, so a reused number is never killed.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";

/** How long the process has to end by itself. It has nothing left to save when this is armed. */
export const END_WITHIN_MS = 5_000;

const HELPER = fileURLToPath(new URL("./end-helper.ts", import.meta.url));

/** Start the helper: this process is killed if it is still there `ms` from now. It never keeps this process alive. */
export function standBy(ms: number = END_WITHIN_MS): ChildProcess | undefined {
  try {
    // none of this process\x27s own Node options: the helper is three lines and must start whatever they are
    const env = { ...process.env, NODE_OPTIONS: "", NODE_COMPILE_CACHE: "" };
    const helper = spawn(process.execPath, ["--experimental-strip-types", HELPER, String(process.pid), String(ms)], {
      stdio: ["pipe", "ignore", "ignore"],
      cwd: os.tmpdir(),
      env,
    });
    helper.on("error", () => {
      /* no helper: the exit below still runs */
    });
    helper.unref();
    (helper.stdin as unknown as { unref?: () => void } | null)?.unref?.();
    return helper;
  } catch {
    return undefined; // no process to be had: the exit below still runs
  }
}

/** Say the line, then end with `code`; if that does not happen within END_WITHIN_MS, the process is killed. */
export function endSurely(code: number, line: string, ms: number = END_WITHIN_MS): void {
  standBy(ms);
  process.stderr.write(`${line}\n`, () => process.exit(code));
}
