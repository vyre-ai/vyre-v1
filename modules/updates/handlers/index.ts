// Capability handlers for updates (spec 3.10, b13 releases; ARCH 7.10). Channel, check, status, history, compatibility and health are in channels.ts;
// apply and roll back are in apply.ts. Every capability but app_compat and whats_new needs server.update (the pipeline checks it).

import { app_compat, health, history } from "./channels.ts";
import { channel_set, check, status } from "./machine.ts";
import { apply, rollback } from "./apply.ts";
import { whats_new } from "./whats-new.ts";

export type { Installer, ReleaseFeed, UpdateCtx, UpdateDrivers } from "./channels.ts";
export { configureUpdates } from "./channels.ts";

export const handlers = {
  "updates.status": status,
  "updates.channel_set": channel_set,
  "updates.check": check,
  "updates.apply": apply,
  "updates.rollback": rollback,
  "updates.history": history,
  "updates.app_compat": app_compat,
  "updates.health": health,
  "updates.whats_new": whats_new,
};
