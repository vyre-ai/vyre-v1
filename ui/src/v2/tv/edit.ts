// What a press or a drag changes in the slides: move, remove, add. Each one is said on screen, with its Undo.
import type { SurfaceCtx } from "../surface.ts";
import type { View } from "./render.ts";
import { nameOf } from "./slides.ts";
import type { Fields, Slide } from "./queries.ts";

export interface Editor {
  ctx(): SurfaceCtx;
  v: View;
  say(note: string, back?: (() => Promise<void>) | null): void;
  failed(e: unknown): void;
  redraw(): void;
  load(force?: boolean): Promise<void>;
  go(i: number): void;
  /** The slide just changed stays a little longer. */
  hold(): void;
}

export function editing({ ctx, v, say, failed, redraw, load, go, hold }: Editor) {
  const moveTo = async (id: string, to: number): Promise<void> => {
    const from = v.slides.findIndex((s) => s.id === id);
    if (from < 0 || to < 0 || to >= v.slides.length || from === to) return redraw();
    const [slide] = v.slides.splice(from, 1);
    v.slides.splice(to, 0, slide!);
    v.i = to;
    hold();
    redraw();
    try {
      await ctx().data.act("tv.move", { id, to });
    } catch (e) {
      await load(true);
      return failed(e);
    }
    say(`${nameOf(slide!)} is slide ${to + 1} now.`, async () => {
      await ctx().data.act("tv.move", { id, to: from });
    });
    await load();
  };

  const removeOne = async (id: string): Promise<void> => {
    const at = v.slides.findIndex((s) => s.id === id);
    const slide = v.slides[at];
    if (!slide) return;
    try {
      await ctx().data.act("tv.remove", { id });
    } catch (e) {
      return failed(e);
    }
    const { id: _id, figure: _figure, ...fields } = slide;
    say(`${nameOf(slide)}: removed.`, async () => {
      const made = (await ctx().data.act("tv.add", { slide: fields })) as { id: string };
      await ctx().data.act("tv.move", { id: made.id, to: at });
    });
    await load();
  };

  const addOne = async (slide: Fields): Promise<void> => {
    let id: string;
    try {
      id = ((await ctx().data.act("tv.add", { slide })) as { id: string }).id;
    } catch (e) {
      return failed(e);
    }
    v.adding = "";
    say(`${nameOf(slide)}: added.`, async () => {
      await ctx().data.act("tv.remove", { id });
    });
    await load();
    const at = v.slides.findIndex((s) => s.id === id);
    if (at >= 0) {
      hold();
      go(at);
    }
  };

  return { moveTo, removeOne, addOne };
}
