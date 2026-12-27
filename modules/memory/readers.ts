// Who reads what an agent writes into memory: the door asks before the facts from memory go into words that others can open (host/src/daemon/daemon.ts, carriedWordsShut).
import { loadFact } from "./projections.ts";
import type { Layer, MemCtx } from "./projections.ts";
import { loadPage } from "./pages.ts";
import { targetOf, whoOpens } from "./read-words.ts";
import type { Target } from "./read-words.ts";

/** Null: not known, so everybody counts. */
export async function memoryReaders(ctx: MemCtx, input: { factId?: string; pageId?: string; layer?: Layer; agentId?: string; projectId?: string }): Promise<string[] | null> {
  const t = target(ctx, input);
  if (t === null || t.chat !== undefined) return null;
  return t.layer === "person" ? [t.owner] : whoOpens(ctx, t);
}

function target(ctx: MemCtx, i: Parameters<typeof memoryReaders>[1]): Target | null {
  if (i.factId !== undefined) {
    const fact = loadFact(ctx, i.factId);
    return fact && targetOf(fact);
  }
  if (i.pageId !== undefined) {
    const p = loadPage(ctx, i.pageId);
    return p && { layer: p.layer, owner: p.ownerRef, agentId: p.agentId, projectId: p.projectId };
  }
  // a new page goes where memory.page.put puts it (handlers/pages.ts)
  const layer: Layer = i.layer ?? (i.projectId ? "project" : i.agentId ? "agent" : "space");
  return { layer, owner: layer === "person" ? ctx.principal.id : "", agentId: i.agentId ?? null, projectId: i.projectId ?? null };
}
