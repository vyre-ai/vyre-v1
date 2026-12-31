// How a server in a container, with no vyre-server inside it, asks the machine it runs on to update. Two one-line files in the data folder:
//   updates-wish    written here: the channel to follow, a number that goes up with each choice of channel, and one that goes up with each press of Update.
//   updates-answer  written by a timer on the server machine: what it is doing and what it last handled.
// The answer is matched as a whole line and never trusted beyond that. The protocol is shared with scripts/install/linux and is not extended on one side only.
import fs from "node:fs";
import path from "node:path";

export type WishChannel = "stable" | "beta";
export type MachineState =
  | "idle"
  | "updating"
  | "done"
  | "current"
  | "went-back"
  | "unreachable"
  | "failed"
  | "custom"
  | "off";

export interface MachineAnswer {
  state: MachineState;
  channel: WishChannel | "nightly";
  version: string;
  /** the number of the last choice of channel the machine followed */
  chosen: number;
  /** the number of the last press it acted on */
  press: number;
  /** epoch seconds */
  at: number;
}

export interface Wish {
  channel: WishChannel;
  chosen: number;
  press: number;
}

export interface Machine {
  /** The machine's answer when it is well formed and recent enough, else null. `now` is in milliseconds. */
  answer(now: number): MachineAnswer | null;
  wish(): Wish | null;
  ask(wish: Wish): void;
}

const MAX_BYTES = 300;
const FRESH_MS = 5 * 60_000;
/** An update restarts things and can be quiet for a long while. */
const FRESH_UPDATING_MS = 30 * 60_000;

const PART = "[0-9A-Za-z-]+";
const VERSION = `\\d+\\.\\d+\\.\\d+(?:-${PART}(?:\\.${PART})*)?(?:\\+${PART}(?:\\.${PART})*)?`;
const ANSWER = new RegExp(
  `^state=(idle|updating|done|current|went-back|unreachable|failed|custom|off) channel=(stable|beta|nightly) version=(${VERSION}) chosen=(\\d{1,12}) press=(\\d{1,12}) at=(\\d{1,12})\\n$`,
);
const WISH = /^channel=(stable|beta) chosen=(\d{1,12}) press=(\d{1,12})\n$/;

/** A small plain file's text; null when it is not there, cannot be read, is not a plain file or is longer than the protocol allows. */
function readLine(file: string): string | null {
  let fd: number | undefined;
  try {
    // non-blocking: a pipe left under this name must not hang the server
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) return null;
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return read > MAX_BYTES ? null : buffer.toString("utf8", 0, read);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function machineFiles(dataDir: string): Machine {
  const wishFile = path.join(dataDir, "updates-wish");
  const answerFile = path.join(dataDir, "updates-answer");
  return {
    answer(now) {
      const m = ANSWER.exec(readLine(answerFile) ?? "");
      if (!m) return null;
      const answer: MachineAnswer = {
        state: m[1] as MachineState,
        channel: m[2] as MachineAnswer["channel"],
        version: m[3] as string,
        chosen: Number(m[4]),
        press: Number(m[5]),
        at: Number(m[6]),
      };
      const limit = answer.state === "updating" ? FRESH_UPDATING_MS : FRESH_MS;
      return Math.abs(now - answer.at * 1000) < limit ? answer : null;
    },
    wish() {
      const m = WISH.exec(readLine(wishFile) ?? "");
      return m ? { channel: m[1] as WishChannel, chosen: Number(m[2]), press: Number(m[3]) } : null;
    },
    ask({ channel, chosen, press }) {
      const tmp = `${wishFile}.tmp`;
      fs.writeFileSync(tmp, `channel=${channel} chosen=${chosen} press=${press}\n`, { mode: 0o644 });
      fs.renameSync(tmp, wishFile);
    },
  };
}
