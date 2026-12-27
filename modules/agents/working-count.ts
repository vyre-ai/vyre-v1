// An agent reads as working while it has open turns, counted up and down by the engine's events (crud.ts onTurn). An event that never came (a server killed between closing a turn and telling it, a turn an
// older version closed without telling) would leave it "Working" for ever, so the count is held against the engine's own turns. It is only ever lowered: an old row left open is no work.
import type { AgentsCtx } from "./projections.ts";

/** `seen`: how each agent that counts too many looked in the round before. Only one that looks the same twice is put right: the news of a turn that just ended may still be on its way. Returns who was. */
export async function settleWorking(ctx: AgentsCtx, seen: Map<string, string>): Promise<string[]> {
  const busy = ctx.db.all(`SELECT "id", "working", "lastActiveAt" FROM agents_agent WHERE "working" > 0 AND "deletedAt" IS NULL`) as Record<string, unknown>[];
  const before = new Map(seen);
  seen.clear();
  if (busy.length === 0 || !ctx.call) return [];
  const { open } = (await ctx.call("host.hook.call.engine.open_turns", { input: {} })) as { open: Record<string, number> };
  const settled: string[] = [];
  for (const a of busy) {
    const id = String(a["id"]);
    const real = open[id] ?? 0;
    if (Number(a["working"]) <= real) continue;
    const look = JSON.stringify([a["working"], a["lastActiveAt"], real]);
    if (before.get(id) !== look) {
      seen.set(id, look);
      continue;
    }
    ctx.db.run(`UPDATE agents_agent SET "working" = ? WHERE "id" = ? AND "working" = ? AND "lastActiveAt" IS ?`, real, id, a["working"], a["lastActiveAt"]);
    settled.push(id);
  }
  return settled;
}
