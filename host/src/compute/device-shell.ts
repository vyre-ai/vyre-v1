// Commands a Space sends to a person's own computer over the device link (device-link.ts). The Space has already asked whose word it is (modules/terminal/device-lock.ts); this computer does not
// trust it for two things it can check itself: the command is for the person this link is signed in as, and that person allowed this Space on this computer (computer-access.ts).
//   Space -> computer  {t:"sh_run", id, person, command, cwd?, env?, clean?}   {t:"sh_stop", id}
//   computer -> Space  {t:"sh_out", id, data}   {t:"sh_exit", id, exitCode}   {t:"sh_no", id, reason}
import path from "node:path";
import type { ShellRun } from "../../../lib/shell-run.ts";

export interface DeviceShell {
  /** The same way this computer runs its own Vyre commands (seams/terminal-host.ts machineShell). */
  run: ShellRun;
  /** The person's home folder here: where a command starts when none is named. */
  home: string;
  /** Has this person allowed this Space to run commands here? Asked before every command. */
  allowed(person: string, justAsked: boolean): Promise<boolean>;
}

export const NOT_ALLOWED =
  "This computer has not allowed this workspace to run commands on it. Vyre asked on the computer; allow it there, then ask again.";

/** Sent in pieces well under the link's frame limit. */
const PIECE = 256 * 1024;

export function createDeviceShell(o: { shell: DeviceShell; person(): string | null }) {
  const running = new Map<string, AbortController>();
  return {
    /** True when the frame was one of these. */
    frame(m: Record<string, unknown>, say: (m: Record<string, unknown>) => void): boolean {
      const id = typeof m["id"] === "string" ? m["id"] : "";
      if (m["t"] === "sh_stop") {
        running.get(id)?.abort();
        return true;
      }
      if (m["t"] !== "sh_run") return false;
      const no = (reason: string): void => say({ t: "sh_no", id, reason });
      const command = m["command"];
      const person = o.person();
      if (id === "" || running.has(id) || typeof command !== "string") return true;
      if (person === null || m["person"] !== person) {
        no("This computer runs only its own person's commands.");
        return true;
      }
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries((m["env"] ?? {}) as Record<string, unknown>))
        if (typeof v === "string") env[k] = v;
      const home = o.shell.home;
      const asked = typeof m["cwd"] === "string" ? m["cwd"] : "";
      const cwd = path.resolve(home, asked === "~" ? "" : asked.replace(/^~\//, ""));
      const ac = new AbortController();
      running.set(id, ac);
      void (async () => {
        try {
          if (!(await o.shell.allowed(person, m["justAsked"] === true))) return no(NOT_ALLOWED);
          // stopped while the person was being asked: nothing starts
          if (ac.signal.aborted) return say({ t: "sh_exit", id, exitCode: 130 });
          const r = await o.shell.run({
            command,
            cwd,
            env,
            ...(m["clean"] === true ? { clean: true } : {}),
            signal: ac.signal,
            onData: (data) => {
              for (let i = 0; i < data.length; i += PIECE) say({ t: "sh_out", id, data: data.slice(i, i + PIECE) });
            },
          });
          say({ t: "sh_exit", id, exitCode: r.exitCode });
        } catch (e) {
          no(e instanceof Error ? e.message : "The command could not be run on this computer.");
        } finally {
          running.delete(id);
        }
      })();
      return true;
    },
    /** The link dropped: nothing runs on with nobody to read it. */
    stopAll(): void {
      for (const ac of running.values()) ac.abort();
    },
  };
}
