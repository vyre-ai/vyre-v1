// A recording is one person showing one task. One that is left running fills the disk for days, so the minute job stops it at the limit and keeps what it has.
import { computerOf, ensure, rowsOf } from "../projections.ts";
import type { CompCtx } from "../projections.ts";
import { finishRecording } from "./record.ts";

export const RECORDING_LIMIT_MS = 60 * 60_000;

/** Returns how many were stopped. One that cannot be stopped is tried again on the next pass. */
export async function stopLongRecordings(ctx: CompCtx): Promise<number> {
  ensure(ctx.db);
  const long = rowsOf(
    ctx.db,
    "SELECT c.* FROM computers_computers c JOIN computers_recordings r ON r.recording_id = c.recording_id WHERE r.state = \x27recording\x27 AND r.started_at <= ?",
    ctx.now() - RECORDING_LIMIT_MS,
  ).map(computerOf);
  let stopped = 0;
  for (const c of long) {
    try {
      await finishRecording(ctx, c, "It stopped at the limit.");
      stopped++;
    } catch (e) {
      ctx.log.warn("a recording past the limit could not be stopped", {
        computerId: c.computerId,
        reason: e instanceof Error ? e.message.slice(0, 200) : "unknown",
      });
    }
  }
  return stopped;
}
