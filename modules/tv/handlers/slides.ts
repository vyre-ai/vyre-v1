// The slides and their order.
import { checkSlide } from "./check.ts";
import { ensure, raise, requireAdminPress } from "../projections.ts";
import type { Slide, TvCtx } from "../projections.ts";
import { slidesOf } from "./slides-read.ts";
import { shareLists } from "./lists.ts";

/** A slideshow longer than this is not read by anybody. */
const MOST = 40;

function changing(ctx: TvCtx): string[] {
  ensure(ctx.db);
  requireAdminPress(ctx);
  return slidesOf(ctx.db).map((s) => s.id);
}
function place(ctx: TvCtx, ids: string[], id: string): number {
  const at = ids.indexOf(id);
  return at >= 0 ? at : raise(ctx, "validation.not_found", "That slide is not on the TV any more.");
}
const number = (ctx: TvCtx, ids: string[]): void => {
  ids.forEach((id, spot) => ctx.db.run("UPDATE tv_slide SET spot = ? WHERE id = ?", spot, id));
};
const changed = (ctx: TvCtx, id: string): void => void ctx.emit("tv.changed", id, { id });

export async function add(ctx: TvCtx, input: { slide: Slide }) {
  const ids = changing(ctx);
  const slide = checkSlide(ctx, input.slide);
  if (ids.length >= MOST)
    return raise(ctx, "validation.precondition_failed", `The TV holds ${MOST} slides. Take one off first.`);
  const id = `tvs_${globalThis.crypto.randomUUID()}`;
  ctx.db.run("INSERT INTO tv_slide (id, spot, slide) VALUES (?, ?, ?)", id, ids.length, JSON.stringify(slide));
  await shareLists(ctx);
  changed(ctx, id);
  return { id };
}

export async function change(ctx: TvCtx, input: { id: string; slide: Slide }) {
  place(ctx, changing(ctx), input.id);
  const slide = checkSlide(ctx, input.slide);
  ctx.db.run("UPDATE tv_slide SET slide = ? WHERE id = ?", JSON.stringify(slide), input.id);
  await shareLists(ctx);
  changed(ctx, input.id);
  return { ok: true };
}

export async function move(ctx: TvCtx, input: { id: string; to: number }) {
  const ids = changing(ctx);
  ids.splice(place(ctx, ids, input.id), 1);
  ids.splice(Math.min(input.to, ids.length), 0, input.id);
  number(ctx, ids);
  changed(ctx, input.id);
  return { ok: true };
}

export async function remove(ctx: TvCtx, input: { id: string }) {
  const ids = changing(ctx);
  ids.splice(place(ctx, ids, input.id), 1);
  ctx.db.run("DELETE FROM tv_slide WHERE id = ?", input.id);
  number(ctx, ids);
  await shareLists(ctx);
  changed(ctx, input.id);
  return { ok: true };
}
