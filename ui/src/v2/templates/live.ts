// The Templates window on the real product: templates.*.
import type { LiveMaps } from "../provider/types.ts";

export const maps: LiveMaps = {
  get: {
    "templates.list": { cap: "templates.list", input: () => ({ limit: 500 }) },
    "templates.preview": { cap: "templates.preview", input: (i) => ({ templateId: String((i as { templateId?: unknown } | null)?.templateId ?? "") }) },
  },
  act: { "templates.install": { cap: "templates.install", input: (i) => i } },
};
