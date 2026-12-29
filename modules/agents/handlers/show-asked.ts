// Once: agents an assistant made for a person, that carried the chat it was asked in and so were left off Team as that chat's helpers (beta 20 and before), become ordinary agents.
// A real helper stays one: it has a job in a chat's crew (the engine says which), or the helper's own role line.
import { MATE_ROLE } from "../../../lib/mate-role.ts";
import { meta, setMeta } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";

export function showAsked(ctx: AgentsCtx, helpers: readonly string[]): number {
  if (meta(ctx.db, "agents.asked_shown") !== undefined) return 0;
  const rows = ctx.db.all(
    `SELECT id FROM agents_agent WHERE kind = 'teammate' AND threadId IS NOT NULL AND projectId IS NULL AND madeBy IS NOT NULL AND COALESCE(json_extract(config, '$.description'), '') <> ?`,
    MATE_ROLE,
  ) as { id: string }[];
  const asked = rows.filter((r) => !helpers.includes(r.id));
  for (const r of asked) ctx.db.run("UPDATE agents_agent SET kind = 'agent', threadId = NULL, updatedAt = ? WHERE id = ?", ctx.now(), r.id);
  setMeta(ctx.db, "agents.asked_shown", "1");
  return asked.length;
}
