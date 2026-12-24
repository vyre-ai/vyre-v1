// What happened to one item, newest first. Offered only to people who may change it, and read when they ask. Never a value.
import { esc } from "../esc.ts";
import { when } from "../files/view.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Past } from "./queries.ts";

const SHOWN = 8;
const DID: Record<Past["action"], string> = {
  created: "added it", used: "used it", revealed: "looked at it", edited: "changed it", moved: "moved it", rotated: "renewed it",
  shared: "shared it", unshared: "took sharing back", exported: "exported it", deleted: "deleted it", restored: "brought it back",
};

export function historyFacts(list: Past[] | null | undefined, id: string, nameOf: (id: string) => string, now: number): string {
  const button = (words: string) => `<button class="vt-link" data-a="history" data-id="${esc(id)}" style="padding-left:0">${words}</button>`;
  if (list === undefined) return `<div class="vt-acts">${button("History")}</div>`;
  if (list === null) return `<div class="vt-fact"><span class="k">History</span><div class="v">The history did not load. ${button("Try again")}</div></div>`;
  const rows = [...list].sort((a, b) => b.at - a.at).slice(0, SHOWN).map((p) => `<li>${esc(nameOf(p.by))} ${DID[p.action]} · ${esc(when(p.at, now))}</li>`).join("");
  return `<div class="vt-fact"><span class="k">History</span><div class="v">${rows ? `<ul class="vt-past">${rows}</ul>` : "Nothing yet."}</div></div>`;
}

export async function readHistory(ctx: SurfaceCtx, id: string): Promise<Past[] | null> {
  return ((await ctx.data.get("vault.history", { id }).catch(() => null)) as Past[] | null) ?? null;
}
