// Once per Space: folders that were moved out of their project or deal before that was refused (host/src/gateway/closed-moves.ts) follow it again, or its lead is asked to look.
import { UNIT_MS, loopYield } from "../../../lib/loop-budget.ts";
import type { ProjectsCtx } from "../projections.ts";
import { call, codeOf } from "../projections.ts";
import { answersFor } from "./folders.ts";

const SWEEP = "tie-strays-v2";
/** The first look, which left some closed projects' folders open to the whole Space and asked their leads. */
const FIRST = "tie-strays-v1";
const TITLE = "A files folder was moved out of its project and no longer follows it: check who can open it";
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

/** The leads asked at the first look have nothing to look at any more when every folder of the record follows it again. */
async function takeAsksAway(ctx: ProjectsCtx, recordIds: ReadonlySet<string>): Promise<void> {
  for (const recordId of recordIds) {
    await loopYield(UNIT_MS);
    let cursor: string | undefined;
    const open: string[] = [];
    do {
      const got = await call<{ tasks: { id: string; title: string; state: string }[]; next?: string }>(ctx, "tasks.list", {
        scope: "record", recordId, includeSnoozed: true, limit: 200, ...(cursor === undefined ? {} : { cursor }),
      });
      open.push(...got.tasks.filter((t) => t.title === TITLE && t.state !== "done" && t.state !== "canceled").map((t) => t.id));
      cursor = got.next;
    } while (cursor !== undefined);
    for (const taskId of open) await call(ctx, "tasks.withdraw", { taskId, note: "The folder follows its project again." });
  }
}

/** Runs after followRecords, which makes both tables it reads. */
export async function tieStrays(ctx: ProjectsCtx): Promise<void> {
  const done = (name: string): boolean => ctx.db.all("SELECT 1 FROM projects_sweeps WHERE name = ?", name).length > 0;
  if (!ctx.call || done(SWEEP)) return;
  const asked = done(FIRST);
  const pairs = ctx.db.all(`SELECT "recordId", "folderId" FROM projects_project WHERE "folderId" IS NOT NULL`) as Pair[];
  // a project's own folder stands in both tables
  const own = new Set(pairs.map((p) => p.folderId));
  const others = ctx.db.all("SELECT record_id AS recordId, folder_id AS folderId FROM projects_record_files") as Pair[];
  pairs.push(...others.filter((p) => !own.has(p.folderId)));
  let all = true;
  const astray = new Set<string>();
  try {
    const { strays } = await call<{ strays: Pair[] }>(ctx, "host.hook.call.access.strays", { input: { pairs } });
    for (const p of strays) {
      await loopYield(UNIT_MS);
      try {
        const { tied } = await call<{ tied: boolean }>(ctx, "host.hook.call.access.tie_back", { input: { folderId: p.folderId, recordId: p.recordId } });
        if (tied) continue;
        astray.add(p.recordId);
        if (asked) continue;
        await call(ctx, "tasks.create", {
          title: TITLE,
          assigned: await leadOf(ctx, p),
          recordId: p.recordId,
          idempotencyKey: `fld-stray:${p.folderId}`,
        });
      } catch (e) {
        all = false;
        astray.add(p.recordId);
        ctx.log.warn("projects: a folder moved out of its project was not looked at; the next start tries again", { folderId: p.folderId, error: codeOf(e) });
      }
    }
    if (asked) await takeAsksAway(ctx, new Set(pairs.map((p) => p.recordId).filter((id) => !astray.has(id))));
  } catch (e) {
    all = false;
    ctx.log.warn("projects: folders moved out of their projects were not looked for; the next start tries again", { error: codeOf(e) });
  }
  if (all) ctx.db.run("INSERT OR IGNORE INTO projects_sweeps (name, done_at) VALUES (?, ?)", SWEEP, ctx.now());
}
