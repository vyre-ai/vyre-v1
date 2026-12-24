// Vyre's end of the key helper: open a door for one command and keep the line to it until the command ends.
import { realClock } from "../../../kernel/src/clock/index.ts";
import net from "node:net";
import { recordKeyUse } from "../egress-ledger.ts";
import { recordSpend } from "../egress-meter.ts";
import { registerPending } from "../egress-sweep.ts";
import { onLines, say } from "./protocol.ts";
import type { DoorRequest, FromHelper } from "./protocol.ts";

export interface Door {
  port: number;
  /** The authority the command must trust: a public certificate. */
  ca: string;
  /** The variables of the keys, each a placeholder. */
  env: Record<string, string>;
  close(): void;
}

export class HelperDown extends Error {
  readonly code = "edge_unavailable";
}

const OPEN_MS = 15_000;
/** How long the helper has to say what it still knows about money after the command ended, before the line is cut. */
const SHUT_MS = 5_000;

export function openDoor(socketPath: string, req: DoorRequest): Promise<Door> {
  return new Promise((resolve, reject) => {
    const line = net.connect(socketPath);
    const close = (): void => {
      say(line, { t: "shut" });
      const late = realClock.setTimer(SHUT_MS, () => line.destroy());
      line.once("close", () => late.cancel());
    };
    const fail = (why: string): void => {
      line.destroy();
      reject(new HelperDown(`The part that keeps keys away from agents did not answer, so the command was not run. (${why})`));
    };
    const timer = realClock.setTimer(OPEN_MS, () => fail("no answer"));
    line.on("error", () => fail("not reachable"));
    line.once("close", () => fail("closed"));
    line.once("close", () => timer.cancel());
    line.once("connect", () => say(line, { t: "open", req }));
    onLines(line, (raw) => {
      const m = raw as FromHelper;
      if (m.t === "opened") {
        timer.cancel();
        resolve({ port: m.port, ca: m.ca, env: m.env, close });
      } else if (m.t === "refused") fail(m.why);
      else if (m.t === "use") {
        recordKeyUse(m.entry).then(
          () => say(line, { t: "ack", id: m.id, ok: true }),
          () => say(line, { t: "ack", id: m.id, ok: false }),
        );
      } else if (m.t === "pending") registerPending(m.pending);
      else if (m.t === "spend") {
        // the answer has gone and the money is spent; a record that cannot be written must not end Vyre
        void recordSpend(m.spend).catch(() => undefined); // standard-ok: the spend sink logs its own failure; the command goes on
      }
    });
  });
}
