// A notice, a Run and an event carry the name of an Automation to where opening it is not asked any more. So it is asked before the name leaves.
import { anyClosed, readersAt } from "../../lib/closed-words.ts";
import { heldReads, versionWritten } from "./authors.ts";
import type { AutoCtx, Automation } from "./projections.ts";
import { HIDDEN } from "./shut.ts";
import { viewersOf } from "./shown-to.ts";

/** How a sentence calls an Automation whose name it may not say. */
export const ONE = "An automation";

type Which = Pick<Automation, "id" | "name" | "version">;

/** Is what an agent had read for this name closed to one of these people? Not known who they are counts as closed. */
async function closedName(ctx: AutoCtx, a: Which, people: () => readonly string[] | null): Promise<boolean> {
  const held = heldReads(versionWritten(ctx.db, a.id, a.version).map((w) => ({ ...w, authors: (w.authors ?? []).filter((x) => x.whole === "name") })));
  if (held.length === 0) return false;
  const who = people();
  for (const r of held) if (await anyClosed(ctx, [r], who, r.person)) return true;
  return false;
}

/** Its name, or `instead` when one of `to` may not have it: without `to`, one of those who may open the Automation. */
export async function nameTold(ctx: AutoCtx, a: Automation, instead = HIDDEN, to?: readonly string[]): Promise<string> {
  const people = (): readonly string[] | null => to ?? (a.kind === "space" ? readersAt(ctx, { places: [{ type: "automation", id: a.id }], people: [] }) : viewersOf(ctx, a));
  return (await closedName(ctx, a, people)) ? instead : a.name;
}

/** The same for a list another part of the product shows to the person who asks for it. */
export async function titlesTold(ctx: AutoCtx, rows: readonly Record<string, unknown>[]): Promise<{ type: "automation"; id: string; title: string }[]> {
  const { principal } = ctx;
  const out: { type: "automation"; id: string; title: string }[] = [];
  for (const r of rows) {
    const a = { id: String(r.id), name: String(r.name), version: Number(r.version) };
    const shut = await closedName(ctx, a, () => (principal.kind === "person" ? [principal.id] : null));
    out.push({ type: "automation", id: a.id, title: shut ? HIDDEN : a.name });
  }
  return out;
}
