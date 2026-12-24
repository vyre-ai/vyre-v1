// No screen code spells out a sample name. The test in names.test.ts opens screens with nothing behind them, so it cannot see a name that only shows once a company has data.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SAMPLE_NAMES = /\b(Mira|Otto|Sage|Rook|Rowan|Ember|Juno|Dex|Jordan|Priya|Dana|Northwind)\b/g;
// Screens ask cast.ts instead, which says plain words to a real company.
const SAMPLE_FILE = /((^|\/)tests\/|\.test\.ts|sample[^/]*\.ts|demo[^/]*\.ts|harness\/|demo\/|fixtures|rig\.ts|testkit\.ts|cast\.ts|threads-data\.ts|phone\/asks\.ts|phone\/settings-data\.ts)/;
/** `mira: "Mira"` only turns an id a company already has into its name. */
/** A pattern that reads what a person typed shows nothing. */
const PATTERN = /\/(?:\\.|[^/\\\n])+\/[a-z]*(?=\.test\()|(?<=\.match\()\/(?:\\.|[^/\\\n])+\/[a-z]*/g;
const BY_ID = /\b(mira|otto|sage|rook|jordan|priya)\s*:\s*\[?\s*["\x27](Mira|Otto|Sage|Rook|Jordan|Priya)["\x27]/g;
/** Made-up people in the pages the test world serves. */
const MADE_UP = new Set(["work/pages.ts"]);

test("no screen code spells out a sample name", () => {
  const root = join(import.meta.dirname);
  const found: string[] = [];
  for (const f of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!f.endsWith(".ts") || SAMPLE_FILE.test(f) || MADE_UP.has(f)) continue;
    const code = readFileSync(join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1").replace(BY_ID, "").replace(PATTERN, "");
    for (const m of code.match(SAMPLE_NAMES) ?? []) found.push(`${f}: ${m}`);
  }
  assert.deepEqual(found, []);
});
