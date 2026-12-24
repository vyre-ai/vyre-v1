// What a TV may see: the lists its number slides are counted from, and nothing else. Set again by every admin press that changes the slides or lets a TV in, so the access follows the slides.
import type { TvCtx } from "../projections.ts";
import { slidesOf } from "./slides-read.ts";

interface Got {
  number?: { meaning?: { rule: { kind: string; type?: string } } };
}

async function listsOnSlides(ctx: TvCtx): Promise<string[]> {
  const lists = new Set<string>();
  for (const { slide } of slidesOf(ctx.db)) {
    if (slide.kind !== "number") continue;
    const got = (await ctx.call("numbers.get", { name: slide.number })) as Got;
    const rule = got.number?.meaning?.rule;
    if (rule?.kind === "records" && rule.type) lists.add(rule.type);
  }
  return [...lists];
}

export async function shareLists(ctx: TvCtx, screenIds?: string[]): Promise<void> {
  const ids =
    screenIds ??
    (ctx.db.all("SELECT id FROM tv_screen WHERE paired_by IS NOT NULL") as Array<{ id: string }>).map((r) => r.id);
  if (ids.length === 0) return;
  const lists = await listsOnSlides(ctx);
  for (const screenId of ids) await ctx.call("access.tv_lists", { screenId, lists });
}
