// @reads /test/upgrade-1-to-2/fill.ts
// @reads /test/upgrade-1-to-2/fill-scale.ts
// @reads /test/upgrade-1-to-2/verify.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const read = (name: string): string => fs.readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const keys = (src: string, re: RegExp): Set<string> => new Set([...src.matchAll(re)].map((m) => m[1]!));

// The check after an upgrade skips what it cannot find, so a name spelled differently in the two files would turn a check off without a word
test("everything the check after an upgrade asks for is written down by the fill", () => {
  // fill-scale.ts adds to the same notes for the big Space
  const written = keys(read("fill.ts") + read("fill-scale.ts"), /(?:witness|W)\.ids\["(\w+)"\]\s*=(?!=)/g);
  const asked = keys(read("verify.ts"), /W\.ids\["(\w+)"\]/g);
  assert.ok(asked.size > 0, "found nothing the check asks for");
  assert.deepEqual([...asked].filter((k) => !written.has(k)), []);
});
