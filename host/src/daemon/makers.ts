// Which agent made which, for the access check: a helper is held to its makers (kernel/src/authorize/makers.ts). Read from the agent records the agents module keeps.
type Db = { run(sql: string, ...args: unknown[]): unknown; all(sql: string, ...args: unknown[]): unknown[] };

/** Which agent made this one, or undefined for one a person made (or a database with no agents yet). */
export function makerOf(db: Db, agentId: string): string | undefined {
  if (db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agents_agent'").length === 0) return undefined;
  const row = db.all("SELECT madeBy FROM agents_agent WHERE id = ?", agentId)[0] as { madeBy?: unknown } | undefined;
  return typeof row?.madeBy === "string" && row.madeBy !== "" ? row.madeBy : undefined;
}


/**
 * Once per Space: helpers made before Vyre wrote down who made them get it from their birth event, whose actor is whoever made them. Once only, so a helper a person has since taken over stays theirs.
 */
export function fillMakers(db: Db, events: readonly { type: string; actor?: string; payload: unknown }[]): void {
  db.run(`CREATE TABLE IF NOT EXISTS host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER NOT NULL)`);
  if (db.all(`SELECT 1 FROM host_passes WHERE "key" = 'agent-makers'`).length > 0) return;
  if (db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agents_agent'").length > 0)
    for (const e of events) {
      if (e.type !== "agent.created" || !e.actor?.startsWith("agt_")) continue;
      const id = (e.payload as { agentId?: unknown } | null)?.agentId;
      if (typeof id === "string" && id !== e.actor) db.run("UPDATE agents_agent SET madeBy = ? WHERE id = ? AND madeBy IS NULL", e.actor, id);
    }
  db.run(`INSERT OR IGNORE INTO host_passes ("key", "at") VALUES ('agent-makers', 0)`);
}
