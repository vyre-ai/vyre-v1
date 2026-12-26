// A fresh start of a Space's agents, the memory half of the printout: how much stays and how much goes, as counts and never as words. Reads only.
// The rule (the lead, #fgd324zk): what a person wrote or confirmed stays. What Vyre learned from chats or through an agent goes, and so does anything nobody can say the source of.
import { heldAmong } from "../../../packages/contracts/src/legal-hold.ts";
import { factItem, pageItem } from "../holds.ts";
import { loadPage, pageToPerson } from "../pages.ts";
import { ensure, rowsOf, sealText } from "../projections.ts";
import type { MemCtx } from "../projections.ts";
import { eraseFact } from "./facts.ts";
import { erasePage } from "./pages.ts";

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

/** The person whose words they are: who typed them, else who last accepted or corrected them, else who agreed to share them. */
const FACT_PERSON = `COALESCE(
  CASE WHEN f.source_kind = 'manual' AND f.proposed_by GLOB 'usr_*' THEN f.proposed_by END,
  (SELECT t.actor FROM memory_trail t WHERE t.fact_id = f.id AND t.actor_kind = 'person' AND t.action IN ('accept', 'edit', 'resolve') ORDER BY t.at DESC LIMIT 1),
  (SELECT p.decided_by FROM memory_promotions p WHERE p.new_fact_id = f.id AND p.status = 'approved' LIMIT 1))`;
const PAGE_PERSON = `(SELECT v.by_actor FROM memory_page_versions v WHERE v.page_id = f.page_id AND v.actor_kind = 'person' ORDER BY v.version DESC LIMIT 1)`;

/**
 * The deleting: what a person wrote inside an agent's memory moves into that person's own private memory, sealed like the rest of it, and everything no person wrote or confirmed goes, by the same erase a
 * person's own press uses. Only what was there at `before`: what a new agent learned since stays. `dry` only says whether something that would go is on legal hold.
 */
export async function freshStartClearMemory(ctx: MemCtx, i: { before: number; dry?: boolean }): Promise<{ held: boolean; moved: number; erased: number }> {
  ensure(ctx.db);
  const facts = rowsOf(ctx.db, `SELECT * FROM memory_facts f WHERE f.learned_at <= ? AND NOT ${PERSONS_FACT}`, i.before);
  const pages = rowsOf(ctx.db, `SELECT * FROM memory_pages f WHERE f.created_at <= ? AND NOT ${PERSONS_PAGE}`, i.before);
  const held = (await heldAmong(ctx, [...facts.map(factItem), ...pages.map(pageItem)])).held.size > 0;
  if (i.dry === true) return { held, moved: 0, erased: 0 };
  if (held) throw new Error("something in memory is on legal hold");
  const factsOut = rowsOf(ctx.db, `SELECT f.id, f.text, ${FACT_PERSON} AS person FROM memory_facts f WHERE f.layer = 'agent' AND f.learned_at <= ? AND ${PERSONS_FACT}`, i.before);
  for (const r of factsOut) {
    const [id, person] = [String(r["id"]), String(r["person"])];
    ctx.db.run(
      `UPDATE memory_facts SET layer = 'person', owner_ref = ?, agent_id = NULL, project_id = NULL, audience = NULL, text = '', sealed = ?, enc = 2 WHERE id = ?`,
      person,
      sealText(ctx, person, String(r["text"])),
      id,
    );
    ctx.db.run("DELETE FROM memory_vectors WHERE doc_kind = 'fact' AND doc_id = ?", id);
  }
  const pagesOut = rowsOf(ctx.db, `SELECT f.page_id AS id, ${PAGE_PERSON} AS person FROM memory_pages f WHERE f.layer = 'agent' AND f.created_at <= ? AND ${PERSONS_PAGE}`, i.before);
  for (const r of pagesOut) pageToPerson(ctx, String(r["id"]), String(r["person"]));
  for (const r of facts) eraseFact(ctx, String(r["id"]), "fresh start");
  for (const r of pages) {
    const page = loadPage(ctx, String(r["page_id"]));
    if (page) erasePage(ctx, page, "fresh start");
  }
  return { held: false, moved: factsOut.length + pagesOut.length, erased: facts.length + pages.length };
}

