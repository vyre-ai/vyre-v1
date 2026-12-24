// Turning an automation on starts its clock from that moment.
import type { AutoCtx, Automation } from "../projections.ts";
import { clearMissed } from "./missed.ts";
import { remember } from "./remember.ts";
import { readState, saveCursor, saveRequestOpen } from "./state.ts";

/** Times while it was off were nobodys plan: not missed, not run. A backlog that waits for the owners choice stays, as long as its schedule does. */
export function restartSchedule(ctx: AutoCtx, automation: Automation): void {
  const items = remember(ctx, automation, ctx.now());
  const state = readState(ctx.db, automation.id);
  if (state?.requestOpen) {
    if (items.some((item) => item.plan === state.askedPlan)) return;
    saveRequestOpen(ctx.db, automation.id, undefined, ctx.now());
  }
  saveCursor(ctx.db, automation.id, ctx.now());
  clearMissed(ctx.db, automation.id);
}
