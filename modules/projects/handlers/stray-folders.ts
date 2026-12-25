// Once per Space: folders that were moved out of their project or deal before that was refused (host/src/gateway/closed-moves.ts) follow it again, or its lead is asked to look.
import { UNIT_MS, loopYield } from "../../../lib/loop-budget.ts";
import type { ProjectsCtx } from "../projections.ts";
import { call, codeOf } from "../projections.ts";
import { answersFor } from "./folders.ts";

const SWEEP = "tie-strays-v1";
type Pair = { folderId: string; recordId: string };

/** The project's lead, else whoever answers for the record. */
async function leadOf(ctx: ProjectsCtx, p: Pair): Promise<{ kind: "person" | "role"; id: string }> {
  const leads = ctx.db.all(
    `SELECT m."principal" FROM projects_member m JOIN projects_project p ON p."projectId" = m."projectId" WHERE p."recordId" = ? AND m."role" = 'lead'`,
    p.recordId,
  ) as { principal: string }[];
  const person = leads.find((l) => l.principal.startsWith("usr_"));
  return person ? { kind: "person", id: person.principal } : answersFor(ctx, p.recordId);
}

/** Runs after followRecords, which makes both tables it reads. */
export async function tieStrays(ctx: ProjectsCtx): Promise<void> {
  if (!ctx.call || ctx.db.all("SELECT 1 FROM projects_sweeps WHERE name = ?", SWEEP).length > 0) return;
  const pairs = ctx.db.all(`SELECT "recordId", "folderId" FROM projects_project WHERE "folderId" IS NOT NULL`) as Pair[];
  // a project's own folder stands in both tables
  const own = new Set(pairs.map((p) => p.folderId));
  const others = ctx.db.all("SELECT record_id AS recordId, folder_id AS folderId FROM projects_record_files") as Pair[];
  pairs.push(...others.filter((p) => !own.has(p.folderId)));
  let all = true;
  try {
    const { strays } = await call<{ strays: Pair[] }>(ctx, "host.hook.call.access.strays", { input: { pairs } });
    for (const p of strays) {
      await loopYield(UNIT_MS);
      try {
        const { tied } = await call<{ tied: boolean }>(ctx, "host.hook.call.access.tie_back", { input: { folderId: p.folderId, recordId: p.recordId } });
        if (tied) continue;
        await call(ctx, "tasks.create", {
          title: "A files folder was moved out of its project and no longer follows it: check who can open it",
          assigned: await leadOf(ctx, p),
          recordId: p.recordId,
          idempotencyKey: `fld-stray:${p.folderId}`,
        });
      } catch (e) {
        all = false;
        ctx.log.warn("projects: a folder moved out of its project was not looked at; the next start tries again", { folderId: p.folderId, error: codeOf(e) });
      }
    }
  } catch (e) {
    all = false;
    ctx.log.warn("projects: folders moved out of their projects were not looked for; the next start tries again", { error: codeOf(e) });
  }
  if (all) ctx.db.run("INSERT OR IGNORE INTO projects_sweeps (name, done_at) VALUES (?, ?)", SWEEP, ctx.now());
}
