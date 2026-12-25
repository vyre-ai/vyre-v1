// What a TV may see: the lists its number slides are counted from, and nothing else. Set again by every admin press that changes the slides or lets a TV in, so the access follows the slides.
// Only a person's press gives a TV anything, so an agent's change never sets the lists, and it can not add a slide that would need one the TV does not read.
import { raise } from "../projections.ts";
import type { Slide, TvCtx } from "../projections.ts";
import { slidesOf } from "./slides-read.ts";

interface Got {
  number?: { meaning?: { rule: { kind: string; type?: string } } };
}

async function listOf(ctx: TvCtx, slide: Slide): Promise<string | undefined> {
  if (slide.kind !== "number") return undefined;
  const got = (await ctx.call("numbers.get", { name: slide.number })) as Got;
  const rule = got.number?.meaning?.rule;
  return rule?.kind === "records" ? rule.type : undefined;
}

async function listsOnSlides(ctx: TvCtx): Promise<string[]> {
  const lists = new Set<string>();
  for (const { slide } of slidesOf(ctx.db)) {
    const list = await listOf(ctx, slide);
    if (list) lists.add(list);
  }
  return [...lists];
}

const screensOn = (ctx: TvCtx): string[] =>
  (ctx.db.all("SELECT id FROM tv_screen WHERE paired_by IS NOT NULL") as Array<{ id: string }>).map((r) => r.id);

/** Asked before an agent's slide is saved. */
export async function refuseNewList(ctx: TvCtx, slide: Slide): Promise<void> {
  if (ctx.principal.kind !== "agent" || screensOn(ctx).length === 0) return;
  const list = await listOf(ctx, slide);
  if (list && !(await listsOnSlides(ctx)).includes(list))
    raise(
      ctx,
      "permission.no_grant",
      "A TV is on and does not show this list yet. Add this slide yourself on the TV page.",
    );
}

export async function shareLists(ctx: TvCtx, screenIds?: string[]): Promise<void> {
  if (ctx.principal.kind === "agent") return;
  const ids = screenIds ?? screensOn(ctx);
  if (ids.length === 0) return;
  const lists = await listsOnSlides(ctx);
  for (const screenId of ids) await ctx.call("access.tv_lists", { screenId, lists });
}
