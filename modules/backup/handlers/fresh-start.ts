// The backup a fresh start of a Space stands on (Forum #kqz0bpb4). A big Space needs one made by the server's command: Vyre's own backup holds the whole Space in memory.
import { drivers, failWith, hostRow, need, openTarget, runBackup, targetOf, writeConfig } from "./run.ts";
import type { BackupCtx, BackupTarget, HostBackup } from "./run.ts";
import { verify } from "./restore.ts";

/** A backup made by the server's command counts for this long, from the moment it was begun: what changed later is not in it. */
export const FRESH_MS = 2 * 60 * 60_000;

type Found = HostBackup & { begun: number; target: BackupTarget };

/** When a backup was begun, as its name says: a copied file has a new time on disk and old data. Only the ones a person asked for: the server never clears those away by itself. */
function begunAt(name: string): number | null {
  const m = /^vyre-manual-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z(?:-\d+)?\.tar\.gz$/.exec(name);
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : null;
}

/** The backups of the last 2 hours made by the server's command, the newest first. It puts them in its own folder, also when Vyre's backups go somewhere else. */
async function freshOnes(ctx: BackupCtx): Promise<{ fresh: Found[]; unread: boolean }> {
  const places = [drivers?.defaultTarget, targetOf(ctx)?.target].filter((t) => t !== undefined);
  const found = new Map<string, Found>();
  let unread = false;
  for (const place of places) {
    try {
      const target = await openTarget(ctx, place);
      for (const b of (await target.listHost?.()) ?? []) {
        const begun = begunAt(b.name);
        if (begun !== null && begun <= ctx.now() && ctx.now() - begun < FRESH_MS) found.set(b.name, { ...b, begun, target });
      }
    } catch {
      unread = true;
    }
  }
  return { fresh: [...found.values()].sort((a, b) => b.begun - a.begun), unread };
}

const small = (ctx: BackupCtx): Promise<boolean> => need(ctx).source.fits();

/** For the owner before the press: the backup it would stand on, or whether Vyre can make one itself. Nothing is opened yet. */
export async function freshStartLook(ctx: BackupCtx): Promise<{ ready: boolean; at?: number }> {
  const newest = (await freshOnes(ctx)).fresh[0];
  return newest ? { ready: true, at: newest.begun } : { ready: targetOf(ctx) !== null && (await small(ctx)) };
}

/** The backup before a fresh start: one the server's command just made, or one made now; read back and kept. Anything less is an error, and nothing is deleted. */
export async function freshStartBackup(ctx: BackupCtx): Promise<{ backupId: string }> {
  const no = (why: string): never => failWith(ctx.trace.traceId, "validation.precondition_failed", why);
  const { fresh, unread } = await freshOnes(ctx);
  for (const b of fresh) if (await b.target.checkSpace?.(b.name)) return { backupId: hostRow(b).backupId };
  if (!(await small(ctx))) {
    if (fresh.length === 0 && unread) return no("Vyre can not read the folder with the server's backups, so nothing was deleted. Check that folder on the server, then start fresh again.");
    const why = fresh.length > 0 ? "The backup on the server is damaged" : "There is no backup from the last 2 hours";
    return no(`${why}, so nothing was deleted. Run "vyre-server backup" on the server, then start fresh again.`);
  }
  const made = await runBackup(ctx, "manual");
  if (!made.ok) return no(`The backup did not work, so nothing was deleted. ${made.reason ?? ""}`.trim());
  const { ok } = await verify(ctx, { backupId: made.backupId });
  if (!ok) return no("The backup could not be read back, so nothing was deleted.");
  writeConfig(ctx, `keep:${made.backupId}`, made.backupId);
  return { backupId: made.backupId };
}
