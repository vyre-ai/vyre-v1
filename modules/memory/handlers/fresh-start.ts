// A fresh start of a Space's agents, the memory half of the printout: how much stays and how much goes, as counts and never as words. Reads only.
// The rule (the lead, #fgd324zk): what a person wrote or confirmed stays. What Vyre learned from chats or through an agent goes, and so does anything nobody can say the source of.

interface Db {
  all(sql: string, ...a: unknown[]): unknown[];
}

/** A live fact a person typed in, accepted, corrected, or agreed to share. proposed_by is the caller itself, so an agent that saves for a person is not taken for the person. */
const PERSONS_FACT = `(f.status IN ('proposed', 'current') AND (
  (f.source_kind = 'manual' AND f.proposed_by GLOB 'usr_*')
  OR EXISTS (SELECT 1 FROM memory_trail t WHERE t.fact_id = f.id AND t.actor_kind = 'person' AND t.action IN ('accept', 'edit', 'resolve'))
  OR EXISTS (SELECT 1 FROM memory_promotions p WHERE p.new_fact_id = f.id AND p.status = 'approved' AND p.decided_by GLOB 'usr_*')))`;
const PERSONS_PAGE = `EXISTS (SELECT 1 FROM memory_page_versions v WHERE v.page_id = f.page_id AND v.actor_kind = 'person')`;

export interface FreshMemory {
  stay: number;
  go: number;
  /** Of those that stay, how many sit in an agent's own memory today and must be brought out before the agent goes. */
  moveOut: number;
}

export function freshStartMemory(ctx: { db: Db }): FreshMemory {
  const out: FreshMemory = { stay: 0, go: 0, moveOut: 0 };
  const tables = [
    ["memory_facts", PERSONS_FACT],
    ["memory_pages", PERSONS_PAGE],
  ] as const;
  for (const [table, persons] of tables) {
    const [r] = ctx.db.all(
      `SELECT COUNT(*) AS n, IFNULL(SUM(mine), 0) AS stay, IFNULL(SUM(mine AND layer = 'agent'), 0) AS move_out
       FROM (SELECT f.layer AS layer, ${persons} AS mine FROM ${table} f)`,
    ) as Record<string, unknown>[];
    const stay = Number(r?.["stay"] ?? 0);
    out.stay += stay;
    out.go += Number(r?.["n"] ?? 0) - stay;
    out.moveOut += Number(r?.["move_out"] ?? 0);
  }
  return out;
}
