// The Dashboard on the product's own capabilities. The layout is the dashboard module's; every figure is the numbers engine's.
import type { LiveMaps } from "../provider/types.ts";
import type { NumberInfo } from "./queries.ts";

type Listed = Omit<NumberInfo, "suggested"> & { suggestions?: NumberInfo["suggested"][] };

export const maps: LiveMaps = {
  get: {
    "dashboard.page": { cap: "dashboard.get" },
    "dashboard.numbers": { cap: "numbers.list", out: (a) => ((a as { numbers?: Listed[] } | null)?.numbers ?? []).map(({ suggestions, ...n }) => ({ ...n, suggested: suggestions?.[0] })) },
    "dashboard.value": { cap: "numbers.value" },
    "dashboard.things": { cap: "numbers.things", out: (a) => (a as { things?: unknown[] } | null)?.things ?? [] },
    "dashboard.count": { cap: "records.counts" },
  },
  act: {
    "dashboard.save": { cap: "dashboard.save" },
    "dashboard.discard": { cap: "dashboard.discard" },
    "dashboard.publish": { cap: "dashboard.publish" },
    "numbers.type": { cap: "numbers.type" },
    "numbers.approve": { cap: "numbers.approve" },
    "numbers.dismiss": { cap: "numbers.dismiss" },
  },
};
