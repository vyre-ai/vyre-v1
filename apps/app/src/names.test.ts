// The screens of the 1.0 app and the shared pieces spell out no sample person or company: a real company only ever sees its own. ui/src/v2 has its own two tests (names.test.ts, names-source.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const NAMES = /\b(Mira|Otto|Sage|Rook|Rowan|Juno|Dex|Jordan|Priya|Dana|Northwind|Harbor|Tidewater|Lantern Hill|Westbrook|Maya|Ian|Elena|Rivera|Omar|Sara)(?![A-Za-z])|@(omar|sara|maya|elena)\b|\b(northwind|harbor|riveraholdings)\.(example|vyre\.run)\b/g;
/** Sample content: tests, their support, and the design trial. */
const SAMPLE_FILE = /(\.test\.|\.support\.|sample[^/]*(\.tsx?$|\/)|demo|harness|fixtures|testkit|test-runtime|tests-runtime|__screens__)/;
/** The made-up workspaces that only shell/spaces/sample.tsx draws. */
const SEEDS = "apps/app/src/shell/spaces/model.ts";
/** Not a person: the colour called Sage and the accounting product of that name. */
const OTHER_SAGE = /\["sage", "Sage"\]|\["Sage", "sage"\]|"sage",\s*"Sage"/g;
/** Data no screen of the product reads: the kit's `frozen...Props` for its screen tests (at the end of their files), its block samples, and the prototype's seed spaces. */
const FIXTURE = /export const frozen\w+Props[\s\S]*$|export const SEED_SPACES[\s\S]*?\n\];|const SAMPLE_DATA[\s\S]*?\n\};/g;

test("no screen of the app or its shared pieces spells out a sample name", () => {
  const repo = join(import.meta.dirname, "../../..");
  const found: string[] = [];
  for (const dir of ["apps/app/src", "ui/src"]) {
    for (const f of readdirSync(join(repo, dir), { recursive: true, encoding: "utf8" })) {
      const path = `${dir}/${f}`;
      if (!/\.tsx?$/.test(f) || path.startsWith("ui/src/v2/") || SAMPLE_FILE.test(path) || path === SEEDS) continue;
      const code = readFileSync(join(repo, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1").replace(OTHER_SAGE, "").replace(FIXTURE, "");
      for (const m of code.match(NAMES) ?? []) found.push(`${path}: ${m}`);
    }
  }
  assert.deepEqual(found, []);
});
