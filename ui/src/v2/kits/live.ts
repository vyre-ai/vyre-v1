// The Ready-made window on the real product: the kits module answers everything (the company's name is the provider's own session.space).
import type { LiveMaps } from "../provider/types.ts";

const kitId = (i: unknown): string => String((i as { kitId?: unknown } | null)?.kitId ?? "");

export const maps: LiveMaps = {
  get: {
    "kits.list": { cap: "kits.list", input: () => ({ limit: 50 }) },
    "kits.contents": { cap: "kits.preview", input: (i) => ({ kitId: kitId(i) }) },
  },
  act: {
    "kits.add": { cap: "kits.install", input: (i) => ({ kitId: kitId(i), accepted: true }) },
  },
};
