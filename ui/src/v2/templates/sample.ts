// The sample set: what the harness shows with nothing behind it. It is never used on a real Space.
import type { SampleSet } from "../provider/types.ts";

const intake = { templateId: "tpl_a", title: "Client intake", kind: "form", summary: "A form and the records it fills.", version: "1", adds: ["A form", "A client record"] };

export const sample: SampleSet = {
  "templates.list": () => ({ templates: [intake] }),
  "templates.preview": () => ({ template: intake, record_types: ["client"], domains: [], vaultNames: [] }),
  "templates.install": () => ({ installed: [] }),
};
