// The TV on the product's own capabilities. The company's name is the session's own answer.
import type { LiveMaps } from "../provider/types.ts";

export const maps: LiveMaps = {
  get: {
    "tv.show": { cap: "tv.show" },
    "numbers.list": { cap: "numbers.list", out: (a) => ((a as { numbers?: { name: string }[] } | null)?.numbers ?? []).map((n) => n.name) },
  },
  act: {
    "tv.add": { cap: "tv.add" },
    "tv.change": { cap: "tv.change" },
    "tv.move": { cap: "tv.move" },
    "tv.remove": { cap: "tv.remove" },
    "tv.pair": { cap: "tv.pair" },
    "tv.stop": { cap: "tv.stop" },
  },
};
