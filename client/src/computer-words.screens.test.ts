// No screen names the computer by hand: it asks computer-words. The counted lines are sample text that only the preview shows,
// except ai-signin/flow.ts, whose line is shown on a Mac only.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SAMPLE_ONLY: Record<string, number> = {
  "apps/app/src/ai-signin/flow.ts": 1,
  "ui/src/AccessSheet/props.ts": 1,
  "ui/src/v2/phone/settings-data.ts": 2,
  "ui/src/v2/run/board.ts": 3,
  "ui/src/v2/run/views.ts": 1,
  "ui/src/v2/settings/parts-pages.ts": 1,
  "ui/src/v2/settings/parts-sys.ts": 2,
  "ui/src/v2/settings/settings.ts": 1,
  "ui/src/v2/start/parts-views.ts": 3,
};

test("no screen writes this Mac, your Mac or MacBook by hand", () => {
  const found: Record<string, number> = {};
  for (const top of ["ui/src", "apps/app/src"])
    for (const entry of readdirSync(join(root, top), { recursive: true, encoding: "utf8" })) {
      const path = `${top}/${entry}`;
      if (!/\.tsx?$/.test(path) || /\.test\.|sample|computer-words|node_modules/.test(path)) continue;
      const code = readFileSync(join(root, path), "utf8").split("\n").filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line));
      const hits = code.filter((line) => /\b(this|your) Mac\b|\bMacBook\b/i.test(line)).length;
      if (hits) found[path] = hits;
    }
  assert.deepEqual(found, SAMPLE_ONLY);
});
