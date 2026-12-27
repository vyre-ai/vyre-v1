// What a Run reads out of a file ends up in its steps, where nothing names the file any more. So the door tells the runs module of the file before it is opened (invoke.ts), and what the Run read is shown only to
// somebody who may open that file (modules/runs/handlers/step-records.ts).
import { FILE_CONTENT } from "../../../lib/redact.ts";
import { CONNECTOR_CAPS } from "./agent-read.ts";

/** `call` runs a module's host call (the daemon's hook runner). It throws when the file could not be noted: then it is not read. */
export function createRunReads(call: (name: string, input: unknown) => Promise<unknown>): (runId: string, cap: string, input: unknown) => Promise<void> {
  return async (runId, cap, input) => {
    const key = FILE_CONTENT.has(cap) ? "fileId" : CONNECTOR_CAPS.get(cap);
    if (key === undefined || typeof input !== "object" || input === null) return;
    const named = (input as Record<string, unknown>)[key];
    if (typeof named !== "string" || named === "") return;
    // a file of a connected drive: only one Vyre holds has rules of its own here
    const fileId = FILE_CONTENT.has(cap) ? named : ((await call("mounts.item_for_remote", { remoteId: named })) as { fileId?: string | null } | null)?.fileId;
    if (fileId) await call("runs.note_file", { runId, fileIds: [fileId] });
  };
}
