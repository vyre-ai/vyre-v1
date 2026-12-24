// A 2.0 screen never tells a person that something is "not available yet": the line opens the screen that does the job, or it is not there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOTS = ["./", "../../../apps/app/src/v2/"].map((r) => fileURLToPath(new URL(r, import.meta.url)));
const DEAD = /\bnot available\b[^.<`'"]{0,60}\byet\b|\bnot yet available\b|\bis not available yet\b/i;

test("no 2.0 screen says that something is not available yet", () => {
  const found: string[] = [];
  for (const root of ROOTS)
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.test\.|sample/.test(file)) continue;
      readFileSync(join(root, file), "utf8").split("\n").forEach((line, i) => {
        if (!/^\s*(\/\/|\*|\/\*)/.test(line) && DEAD.test(line)) found.push(`${file}:${i + 1}`);
      });
    }
  assert.deepEqual(found, []);
});
