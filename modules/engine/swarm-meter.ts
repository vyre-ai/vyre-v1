// What stops a swarm's running helpers (./swarm.ts): the money ceiling, and for one helper alone the count of its tool calls.
import { all, findSwarm, halt, helpersOf, live, overLimit, type Swarm, type SwarmDeps } from "./swarm.ts";

/** How many tool calls one helper may make. On a plan no money is measured, and a whole turn there reports its use once, so this is what ends a helper that goes round and round. */
export const HELPER_STEPS = 150;

async function stop(d: SwarmDeps, s: Swarm, threadId: string): Promise<void> {
  await d.call("engine.stop_all", { threadId }, s.asker).catch((e: unknown) =>
    d.log?.("a swarm helper could not be stopped", { swarmId: s.id, error: e instanceof Error ? e.message : String(e) }),
  );
}

/** A helper of a member is claimed before its chat exists: on its first call it is told apart, so that it is counted like any other. */
async function bind(d: SwarmDeps, threadId: string): Promise<void> {
  if (all(d.db, "SELECT 1 FROM engine_swarm_helper WHERE thread_id = ?", threadId).length > 0) return;
  const waiting = all(
    d.db,
    `SELECT DISTINCT s.id, s.asker, m.thread_id AS member FROM engine_swarm s
       JOIN engine_swarm_helper h ON h.swarm_id = s.id AND h.state = 'sub' AND h.thread_id IS NULL
       JOIN engine_swarm_helper m ON m.swarm_id = s.id AND m.n IS NOT NULL AND m.thread_id IS NOT NULL`,
  );
  for (const row of waiting) {
    const under = (await d.call("chat.helpers.list", { threadId: String(row["member"]) }, String(row["asker"]))) as { helpers: Array<{ threadId: string; title?: string }> };
    const found = under.helpers.find((h) => h.threadId === threadId);
    if (!found) continue;
    d.db.run(
      "UPDATE engine_swarm_helper SET thread_id = ?1 WHERE id = (SELECT id FROM engine_swarm_helper WHERE swarm_id = ?2 AND state = 'sub' AND thread_id IS NULL ORDER BY title = ?3 DESC, at, id LIMIT 1)",
      threadId,
      String(row["id"]),
      found.title ?? "",
    );
    return;
  }
}

/** A turn in this chat made a tool call. Only a swarm's helpers, and theirs, are counted; at the bound one stops, alone. */
export async function stepped(d: SwarmDeps, threadId: string): Promise<void> {
  await bind(d, threadId);
  const where = "thread_id = ? AND state IN ('starting', 'running', 'sub')";
  d.db.run(`UPDATE engine_swarm_helper SET steps = steps + 1 WHERE ${where}`, threadId);
  const row = all(d.db, `SELECT swarm_id, steps FROM engine_swarm_helper WHERE ${where}`, threadId)[0];
  if (row && Number(row["steps"]) >= HELPER_STEPS) await stop(d, findSwarm(d.db, String(row["swarm_id"]))!, threadId);
}

/** Running helpers, not only waiting ones, stop at the money ceiling. Called after each usage row. */
export async function metered(d: SwarmDeps): Promise<void> {
  const open = all(
    d.db,
    `SELECT DISTINCT s.id FROM engine_swarm s JOIN engine_swarm_helper h ON h.swarm_id = s.id
      WHERE s.state IN ('running', 'stopped') AND h.n IS NOT NULL AND h.state IN ('starting', 'running')`,
  );
  for (const row of open) {
    const s = findSwarm(d.db, String(row["id"]))!;
    const over = await overLimit(d, s);
    if (over !== "ceiling" && over !== "unread" && over !== "paid") continue;
    const running = helpersOf(d.db, s.id).filter((h) => h.n !== null && live(h) && h.threadId !== null);
    halt(d, s.id, over);
    for (const h of running) await stop(d, s, h.threadId!);
  }
}
