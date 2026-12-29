// The list of what the first screens load (FIRST in pack-files.cjs) names only files that something loads on request. A style file that comes in with another one (@import) is not such a file:
// with its name on the list the whole app can not be built, and that is found only by building it (28 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { FIRST } = createRequire(import.meta.url)("../pack-files.cjs") as { FIRST: Record<string, string[]> };

/** Every file of ours that some source file loads with import(...), as addresses in the repository. */
function onRequest(): Set<string> {
  const out = new Set<string>();
  for (const from of ["apps/app/src", "apps/app/app", "ui/src/v2", "generated"]) {
    if (!fs.existsSync(path.join(root, from))) continue;
    for (const name of fs.readdirSync(path.join(root, from), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) continue;
      const file = path.join(from, name);
      for (const m of fs.readFileSync(path.join(root, file), "utf8").matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
        const at = m[1]!.startsWith(".") ? path.join(path.dirname(file), m[1]!) : m[1]!.replace(/^@vyre\/ui\//, "ui/");
        for (const end of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) out.add(at + end);
      }
    }
  }
  return out;
}

test("each file the first screens name is loaded on request by something", () => {
  const loaded = onRequest();
  const named = [...new Set(Object.values(FIRST).flat())];
  const stray = named.filter((at) => (at.endsWith("/") ? ![...loaded].some((f) => f.startsWith(at)) : !loaded.has(at)));
  assert.deepEqual(stray, [], "nothing loads these by themselves, so the app can not be built: take them out of FIRST in apps/app/pack-files.cjs");
});
