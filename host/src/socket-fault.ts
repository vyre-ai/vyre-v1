// What a live socket does with a message it cannot take. A throw while one socket's message or close is handled stays with that socket: it is written to the log and never reaches the process, which
// would end the server for everyone on the Space. There is no catch-all for the process here: only the places that run code for one socket use this.
import { errorLine } from "./daemon/safe-request.ts";

type Report = (fault: { error: string; stack?: string }) => void;
let report: Report = (fault) => process.emitWarning(`a socket message could not be handled: ${fault.error}`);

/** The daemon's log takes the reports. */
export function onSocketFault(to: Report): void {
  report = to;
}

/** Runs what one socket caused. False when it threw. */
export function contained(run: () => void): boolean {
  try {
    run();
    return true;
  } catch (e) {
    try {
      report(errorLine(e));
    } catch {
      return false; // logging never decides whether the server lives
    }
    return false;
  }
}

/** A socket message as the object it must be, or null: broken text, null, a number, a string and a list are refused before any field is read. */
export function messageObject(data: Buffer | string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(typeof data === "string" ? data : data.toString("utf8"));
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
