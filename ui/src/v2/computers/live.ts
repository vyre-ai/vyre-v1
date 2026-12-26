// The Compute Manager on the product's own capabilities. Who may see which computer is decided by the machines module.
import type { LiveMaps } from "../provider/types.ts";

export const maps: LiveMaps = {
  get: {
    "compute.list": { cap: "machines.list", out: (a) => (a as { machines?: unknown[] } | null)?.machines ?? [] },
    // the Space server's health check takes many seconds and this page does not show it
    "compute.one": { cap: "machines.get", input: (i) => ({ ...(i as { machineId: string }), doctor: false }) },
    "compute.alerts": { cap: "machines.alerts", out: (a) => (a as { alerts?: unknown[] } | null)?.alerts ?? [] },
  },
};
