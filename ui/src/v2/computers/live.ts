// The Compute Manager on the product's own capabilities. Who may see which computer is decided by the machines module.
import type { LiveMaps } from "../provider/types.ts";

export const maps: LiveMaps = {
  get: {
    "compute.list": { cap: "machines.list", out: (a) => (a as { machines?: unknown[] } | null)?.machines ?? [] },
    // the Space server's health check takes many seconds and this page does not show it
    "compute.one": { cap: "machines.get", input: (i) => ({ ...(i as { machineId: string }), doctor: false }) },
    "compute.alerts": { cap: "machines.alerts", out: (a) => (a as { alerts?: unknown[] } | null)?.alerts ?? [] },
    "compute.internet": { cap: "computers.internet.get" },
  },
  act: {
    // one sign-in of a computer is signed out; its card goes when all of them are
    "compute.remove": { cap: "devices.revoke", out: () => ({ ok: true }) },
    "compute.rename": { cap: "machines.set", out: () => ({ ok: true }) },
    "compute.set": { cap: "machines.set", out: () => ({ ok: true }) },
    // the same Stop as in the chat: it decides who may, and takes back what that answer was still asking
    "compute.stop": { cap: "engine.stop", out: () => ({ ok: true }) },
    "compute.internet.set": { cap: "computers.internet.set" },
    "compute.internet.off": { cap: "computers.internet.off" },
    "compute.internet.test": { cap: "computers.internet.test" },
  },
};
