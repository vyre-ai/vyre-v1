// Settings, as one surface: the page of sentences (view "settings"), the system views of next-sys (ai, link, storage, runtime, install) and Usage.
// from prototypes/next-settings, next-sys; the contract is ui/src/v2/surface.ts (lane s0-host).
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountSettings } from "./settings.ts";
import { mountSys } from "./sys.ts";
import { mountUsage } from "./usage.ts";

const SYS = new Set(["ai", "link", "storage", "runtime", "install"]);
const kindOf = (view: string) => (view === "usage" ? "usage" : SYS.has(view) ? "sys" : "settings");
const make = (el: HTMLElement, ctx: SurfaceCtx): Surface => (kindOf(ctx.view) === "usage" ? mountUsage(el, ctx) : kindOf(ctx.view) === "sys" ? mountSys(el, ctx) : mountSettings(el, ctx));

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let cur = make(el, ctx);
  return {
    way(id) {
      cur.way?.(id);
    },
    update(c) {
      const was = kindOf(ctx.view);
      ctx = { ...ctx, ...c } as SurfaceCtx;
      if (kindOf(ctx.view) !== was) { cur.unmount(); cur = make(el, ctx); } else cur.update(c);
    },
    say: (t) => cur.say?.(t) ?? false,
    hint: () => cur.hint?.() ?? "Ask or change Settings",
    unmount: () => cur.unmount(),
  };
}
