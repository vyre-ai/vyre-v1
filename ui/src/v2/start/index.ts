// Start: getting in (rule L38a, DESIGN-kernel.md). Sign in, join a team, first run, sign out: one line and one action per screen.
// from prototypes/next-start; the contract is ui/src/v2/surface.ts (lane s0-host).
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountStart } from "./start.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  return mountStart(el, ctx);
}
