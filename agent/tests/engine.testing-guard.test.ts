// agent/src/engine/testing/ holds stand-ins for tests only (the scripted model, main's frozen key session). No product file may import them: a product path that reached the
// scripted model would answer a person with a script. Tests, test support and the files inside testing/ itself are the only importers allowed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TESTING = path.join(ROOT, "agent/src/engine/testing");
const CODE = /\.(?:m?js|cjs|tsx?|jsx)$/;
const SKIP_DIRS = new Set(["node_modules", ".git", "tests", "test", "fixtures", "generated", "dist", "build", ".turbo"]);
const TEST_FILE = /\.test\.(?:m?js|cjs|tsx?)$/;

function* productFiles(dir: string): Generator<string> {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (SKIP_DIRS.has(d.name) || d.name.startsWith(".") || full === TESTING) continue;
      yield* productFiles(full);
    } else if (CODE.test(d.name) && !TEST_FILE.test(d.name) && d.name !== "testing.ts") yield full;
  }
}

const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;

test("no product file imports the engine's test stand-ins (agent/src/engine/testing/)", () => {
  assert.ok(fs.existsSync(path.join(TESTING, "fake-model.ts")), "the scripted model lives in testing/");
  const offenders: string[] = [];
  let seen = 0;
  for (const top of ["agent", "modules", "host", "kernel", "lib", "sync", "client", "ui", "apps", "relay", "kits", "sandbox"]) {
    const dir = path.join(ROOT, top);
    if (!fs.existsSync(dir)) continue;
    for (const file of productFiles(dir)) {
      seen++;
      const src = fs.readFileSync(file, "utf8");
      for (const m of src.matchAll(SPEC)) {
        const spec = m[1]!;
        if (!spec.startsWith(".")) continue;
        const target = path.resolve(path.dirname(file), spec);
        if (target === TESTING || target.startsWith(TESTING + path.sep)) offenders.push(`${path.relative(ROOT, file)} -> ${spec}`);
      }
    }
  }
  assert.ok(seen > 100, `the walk found the product files (${seen})`);
  assert.deepEqual(offenders, [], "product code imports a test stand-in");
});
