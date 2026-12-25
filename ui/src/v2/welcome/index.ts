// The way in: from "Welcome to Vyre" to Home, on one line that stays. The app gives `ctx.welcome` (the account, what was saved); without it, as in the harness, the page shows one step on its own (`view`).
import type { Surface, SurfaceCtx } from "../surface.ts";
import { bare } from "./bare.ts";
import { footLine } from "./foot.ts";
import { mountFrame } from "./frame.ts";
import { steps } from "./steps.ts";

export function mount(el: HTMLElement, ctx: SurfaceCtx): Surface {
  return mountFrame(el, ctx, ctx.welcome ?? bare(ctx), { steps, foot: (at, signal) => at.replaceChildren(footLine(at.ownerDocument, signal)) });
}
