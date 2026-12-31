// Which workspaces may run commands on this computer, for which person. Off until that person says yes, asked here, on their own screen, the first time a command arrives; the yes is kept in this computer's data
// folder. A "Not now" is kept while Vyre runs, so one job does not ask again and again. A server can not set or read any of it.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Shows one question on this computer's screen; true only for a clear yes. */
export type AskPerson = (question: string) => Promise<boolean>;

/** macOS's own dialog. The words go in as an argument, never into the script text. No answer is a no. */
export const macAsk: AskPerson = (question) =>
  new Promise((resolve) => {
    execFile(
      "/usr/bin/osascript",
      [
        "-e",
        "on run argv",
        "-e",
        'display dialog (item 1 of argv) with title "Vyre" buttons {"Not now", "Allow"} default button "Not now" giving up after 90',
        "-e",
        "end run",
        question,
      ],
      { timeout: 100_000 },
      (err, stdout) => resolve(!err && /button returned:Allow\b/.test(String(stdout))),
    );
  });

export function createComputerAccess(o: { dataDir: string; ask: AskPerson | null }) {
  const file = path.join(o.dataDir, "computer-access.json");
  const declined = new Set<string>();
  const asking = new Map<string, Promise<boolean>>();
  const read = (): Record<string, boolean> => {
    try {
      const v = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
      return v && typeof v === "object" ? (v as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  };
  return {
    /** `space`: the address this computer dials, which is what the yes is for. `name`: what the person calls it. */
    allowed(space: string, name: string, person: string): Promise<boolean> {
      // two people signed in to one account of this computer are each asked
      const key = `${space}\n${person}`;
      if (read()[key] === true) return Promise.resolve(true);
      if (declined.has(key) || !o.ask) return Promise.resolve(false);
      let p = asking.get(key);
      if (p) return p;
      p = o
        .ask(`Allow "${name || space}" to run commands on this computer when you ask for something that needs it?`)
        .then((yes) => {
          if (yes) {
            fs.mkdirSync(o.dataDir, { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ ...read(), [key]: true }), { mode: 0o600 });
          } else declined.add(key);
          return yes;
        })
        .finally(() => asking.delete(key));
      asking.set(key, p);
      return p;
    },
  };
}
