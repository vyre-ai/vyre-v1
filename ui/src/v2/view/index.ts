// The view surface: opening a file, a published page, a picture or a canvas. `view` says which screen: "file" (default), "live" (a published page, running), "page" or "kit" (the canvas).
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountCanvas } from "./canvas.ts";
import { mountFile } from "./file.ts";
import { mountLivePage } from "./live-page.ts";

export type { Queries, QueryName } from "./queries.ts";

type Screen = "canvas" | "live" | "file";
/** A published page's id opens it running, however the person came to it. */
const screenOf = (c: { view: string; id?: string | undefined }): Screen => (c.view === "page" || c.view === "kit" ? "canvas" : c.view === "live" || c.id?.startsWith("sit_") ? "live" : "file");
const MOUNT = { canvas: mountCanvas, live: mountLivePage, file: mountFile };

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  el.classList.add("v2-view");
  el.dataset["theme"] = ctx.theme;
  let kind = screenOf(ctx);
  let cur: Surface & { hint(): string } = MOUNT[kind](el, ctx);
  let now = ctx;
  return {
    update(p: Partial<SurfaceCtx>): void {
      now = { ...now, ...p };
      if (p.theme) el.dataset["theme"] = p.theme;
      if (screenOf(now) !== kind) {
        cur.unmount();
        kind = screenOf(now);
        cur = MOUNT[kind](el, now);
        return;
      }
      cur.update(p);
    },
    say: (text: string, files?: File[]): boolean => cur.say?.(text, files) ?? false,
    hint: (): string => cur.hint(),
    unmount(): void {
      cur.unmount();
      el.classList.remove("v2-view");
      delete el.dataset["theme"];
    },
  };
}
