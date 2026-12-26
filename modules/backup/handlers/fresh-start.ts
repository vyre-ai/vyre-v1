// The backup a fresh start of a Space stands on (Forum #kqz0bpb4).
import { failWith, runBackup, writeConfig } from "./run.ts";
import type { BackupCtx } from "./run.ts";
import { verify } from "./restore.ts";

/** The backup before a fresh start: made now, opened again and checked, and kept. Anything less is an error, and nothing is deleted. */
export async function freshStartBackup(ctx: BackupCtx): Promise<{ backupId: string }> {
  const made = await runBackup(ctx, "manual");
  if (!made.ok)
    return failWith(ctx.trace.traceId, "validation.precondition_failed", `The backup did not work, so nothing was deleted. ${made.reason ?? ""}`.trim());
  const { ok } = await verify(ctx, { backupId: made.backupId });
  if (!ok)
    return failWith(ctx.trace.traceId, "validation.precondition_failed", "The backup could not be read back, so nothing was deleted.");
  writeConfig(ctx, `keep:${made.backupId}`, made.backupId);
  return { backupId: made.backupId };
}
