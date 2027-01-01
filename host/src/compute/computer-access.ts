// Which workspaces may run commands on this computer, for which person. Off until that person says yes, asked here, on their own screen, the first time a command arrives; the yes is kept in this computer's data
// folder. A "Not now" is kept while Vyre runs, so one job does not ask again and again. A server can not set or read any of it.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Shows one question on this computer's screen; true only for a clear yes. */
export type AskPerson = (question: string, justAsked: boolean) => Promise<boolean>;

/** What osascript is run with. Return presses Allow only for something the person just asked for: a routine or a long job can raise this while they are typing something else, and then only a click allows. */
export function macDialog(question: string, justAsked: boolean): string[] {
  return [
    "-e",
    "on run argv",
    "-e",
    `display dialog (item 1 of argv) with title "Vyre" buttons {"Not now", "Allow"}${justAsked ? ' default button "Allow"' : ""} giving up after 90`,
    "-e",
    "end run",
    question,
  ];
}

/** macOS's own dialog. The words go in as an argument, never into the script text. No answer is a no. */
export const macAsk: AskPerson = (question, justAsked) =>
  new Promise((resolve) => {
    execFile(
      "/usr/bin/osascript",
      macDialog(question, justAsked),
      { timeout: 100_000 },
      (err, stdout) => resolve(!err && /button returned:Allow\b/.test(String(stdout))),
    );
  });

/**
 * What the person is asked, once, in the words guard passed. It promises only what holds: no other member can start a command, but words they write can affect one, and this computer can not check the server.
 * The Space's name is somebody else's text, so it loses quotes and line breaks: a name must not rewrite the question.
 */
export const question = (space: string): string => {
  const name = space.replace(/["\u201c\u201d\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return (
    `Let your agents in \u201c${name}\u201d run commands on this computer for you, also in your routines?\n\n` +
    `Other members can't start one, but whoever can edit those agents or write in those chats can affect what runs. Whoever runs the \u201c${name}\u201d server can run programs here.`
  );
};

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
    allowed(space: string, name: string, person: string, justAsked = false): Promise<boolean> {
      // two people signed in to one account of this computer are each asked
      const key = `${space}\n${person}`;
      if (read()[key] === true) return Promise.resolve(true);
      if (declined.has(key) || !o.ask) return Promise.resolve(false);
      let p = asking.get(key);
      if (p) return p;
      p = o
        .ask(question(name || space), justAsked)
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
