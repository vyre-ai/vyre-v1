// Nothing is read through maps here: a step calls the door itself (`StepCtx.call`), once there is an account.
import type { LiveMaps } from "../provider/types.ts";

export const maps: LiveMaps = {};
