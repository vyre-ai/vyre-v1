// When each agent's computer was last used, kept across restarts, so the 12 hour limit and a job's lease (workspace.ts) go on from where they were.
import { ensure } from "./projections.ts";
import type { Db } from "./projections.ts";

/** Shared with the workspace managers: `touched` is real use, `seen` is when a computer never used since a restart was first looked at. */
export interface UseClock {
  touched: Map<string, number>;
  seen: Map<string, number>;
  /** Saves one use at once (set by the first sync): a restart must not go back to before a quiet spell. */
  save?: (agentId: string, at: number) => void;
}

export const newUseClock = (): UseClock => ({ touched: new Map(), seen: new Map() });

/** A deleted agent leaves no time behind: from the clock too, or the next save would write its row again. */
export function forgetUse(db: Db, clock: UseClock, agentId: string): void {
  clock.touched.delete(agentId);
  clock.seen.delete(agentId);
  db.run("DELETE FROM terminal_last_use WHERE agent_id = ?", agentId);
}

/** The saved times come back into the clock (the later one wins) and the clock's are saved. */
export function syncUseClock(db: Db, clock: UseClock): void {
  ensure(db);
  clock.save = (agentId, at) =>
    db.run(
      "INSERT INTO terminal_last_use (agent_id, touched_at) VALUES (?, ?) ON CONFLICT (agent_id) DO UPDATE SET touched_at = MAX(touched_at, excluded.touched_at)",
      agentId,
      at,
    );
  for (const r of db.all("SELECT agent_id, touched_at FROM terminal_last_use") as Array<{
    agent_id: string;
    touched_at: number;
  }>)
    if (r.touched_at > (clock.touched.get(r.agent_id) ?? 0)) clock.touched.set(r.agent_id, r.touched_at);
  for (const [agentId, at] of clock.touched) clock.save(agentId, at);
  // a first sight never replaces a saved time
  for (const [agentId, at] of clock.seen)
    db.run("INSERT INTO terminal_last_use (agent_id, touched_at) VALUES (?, ?) ON CONFLICT (agent_id) DO NOTHING", agentId, at);
}
