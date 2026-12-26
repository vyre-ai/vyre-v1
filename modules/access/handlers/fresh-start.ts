// A fresh start of a Space's agents, the access half of the file move: an agent's folder stops being the agent's, and exactly the people who could open it before still can.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { builtDecisionSnapshot, changed, nid, storeOf } from "../projections.ts";
import type { AccessCtx, AccessStore, GrantRec, ResourceRec } from "../projections.ts";
import { atLeast, levelFor } from "./share.ts";

/** The folder and what is in it. Things in one folder with the same label and owner and no grant of their own are judged alike, so one of them stands for all. */
export function judged(store: AccessStore, home: ResourceRec): ResourceRec[] {
  const kids = new Map<string, ResourceRec[]>();
  for (const r of store.resources.values())
    if (r.parentId !== null) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r]);
  const own = new Set([...store.grants.values()].map((g) => g.resource.id));
  const out = new Map<string, ResourceRec>();
  const seen = new Set<string>();
  const queue = [home];
  for (let r = queue.pop(); r; r = queue.pop()) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const special = own.has(r.id) || r.row !== undefined || kids.has(r.id);
    out.set(special ? r.id : JSON.stringify([r.type, r.label, r.ownerId, r.parentId]), r);
    queue.push(...(kids.get(r.id) ?? []));
  }
  return [...out.values()];
}

/** What everybody may do with each of these now, as the server decides: with the store's own snapshot whoever is let in only by a role counts as shut out, before and after. Without the agents for a fresh start: they are what it takes away. */
export function levels(store: AccessStore, things: readonly ResourceRec[], now: number, agents = false): Map<string, string | null> {
  const snap = builtDecisionSnapshot(store);
  const out = new Map<string, string | null>();
  for (const p of store.principals.values()) {
    if (p.kind === "agent" && !agents) continue;
    for (const t of things)
      out.set(`${p.id} ${t.id}`, levelFor(store, p.id, store.resources.get(t.id) ?? t, now, undefined, snap));
  }
  return out;
}

/**
 * Whoever may use the agent reads its folder through the agent (kernel snapshot shareHomes). That ends with the agent, so each such grant is written on the folder itself, with the same limits.
 * Compared before anything is saved: if one person would gain or lose anything, nothing changes. A second call finds nothing to do.
 */
export function freshStartAccess(c: Ctx, i: { agentId: string; folderId: string; into: string }): { inProject: boolean } {
  const ctx = c as unknown as AccessCtx;
  const store = storeOf(ctx);
  const home = store.resources.get(i.folderId);
  if (!home) return { inProject: false };
  const above = home.parentId === null ? undefined : store.resources.get(home.parentId);
  const inProject = above !== undefined && above.type !== "folder" && above.type !== "space";
  const parentId = above === undefined || inProject ? home.parentId : i.into;
  const isHome = home.row?.["agentHome"] === i.agentId;
  if (!isHome && parentId === home.parentId) return { inProject };
  const now = ctx.now();
  const things = judged(store, home);
  const before = levels(store, things, now);
  const { agentHome: _home, agentShut: shut, ...row } = home.row ?? {};
  const copies: GrantRec[] =
    !isHome || shut === true
      ? []
      : [...store.grants.values()]
          .filter(
            (g) =>
              g.resource.id === i.agentId &&
              g.subject.id !== home.ownerId &&
              g.subject.id !== i.agentId &&
              g.conditions.narrower === undefined &&
              g.conditions.exception === undefined,
          )
          // no source: a copy that says "audience" would be taken for the choice made on the agent, and taken away with it
          .map((g) => ({
            id: nid("gnt"),
            subject: { ...g.subject },
            resource: { type: home.type, id: home.id },
            level: atLeast("agent", g.level, "edit") ? "edit" : "view",
            conditions: structuredClone(g.conditions),
            by: g.by,
            createdAt: now,
          }));
  const { row: _row, ...rest } = home;
  store.resources.set(home.id, { ...rest, parentId, ...(Object.keys(row).length ? { row } : {}) });
  for (const g of copies) store.grants.set(g.id, g);
  store.invalidate();
  const after = levels(store, things, now);
  const differs = [...before].filter(([k, level]) => after.get(k) !== level).length;
  if (differs > 0) {
    for (const g of copies) store.grants.delete(g.id);
    store.resources.set(home.id, home);
    store.invalidate();
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "Moving an agent's folder would change who can open the files in it, so it was left where it is.",
      details: { folderId: home.id, differs },
    });
  }
  changed(ctx, store, "assignment");
  return { inProject };
}
