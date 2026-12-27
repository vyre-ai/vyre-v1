// @reads /ui/src/v2/registry.ts /apps/app/src/v2/V2Host.tsx
// A stylesheet that every first screen loads must be named in apps/app/pack-files.cjs. One that is not becomes a file of its own, and each first visit waits for it once more (composer.css, coming.css and fresh.css, 27 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const { FIRST } = createRequire(import.meta.url)("../apps/app/pack-files.cjs") as { FIRST: Record<string, string[]> };
const read = (f: string): string => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sheets = (code: string): string[] => [...code.matchAll(/import\("[^"]*?([\w-]+(?:\/[\w-]+)?\.css)"\)/g)].map((m) => `ui/src/v2/${m[1]!.replace(/^v2\//, "")}`);
const missing = (list: string[], visit: string): string[] => list.filter((f) => !FIRST[visit]!.some((at) => (at.endsWith("/") ? f.startsWith(at) : f === at)));

test("the stylesheets under every page come with the first files, signed out and signed in", () => {
  const base = sheets(/base: \(\) => Promise\.all\(\[(.*?)\]\)/s.exec(read("ui/src/v2/registry.ts"))![1]!);
  assert.ok(base.length > 3, "the list of base stylesheets was not found in registry.ts");
  assert.deepEqual(missing(base, "door"), []);
  assert.deepEqual(missing(base, "home"), []);
});

test("the stylesheets the signed-in app loads by itself come with it", () => {
  const own = sheets(read("apps/app/src/v2/V2Host.tsx"));
  assert.ok(own.length > 0, "no stylesheet was found in V2Host.tsx");
  assert.deepEqual(missing(own, "home"), []);
});

test("the stylesheets of the first surface on a computer and on a phone come with it", () => {
  const registry = read("ui/src/v2/registry.ts");
  for (const [surface, visit] of [["shell", "computer"], ["phone", "phone"]] as const) {
    const at = registry.indexOf(`add("${surface}", `);
    const css = sheets(registry.slice(at, registry.indexOf("\n});", at)));
    assert.ok(at > 0 && css.length > 1, `the stylesheets of ${surface} were not found in registry.ts`);
    assert.deepEqual(missing(missing(css, "home"), visit), []);
  }
});
