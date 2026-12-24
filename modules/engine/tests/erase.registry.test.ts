// Every engine table is decided (erase.ts): it holds the words of a chat or what was read for it, and is in CONTENT with the ways it is erased, or it is in NO_CONTENT with the reason it holds none.
// A table added without that decision fails here, so an erase cannot quietly miss a new place.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONTENT, NO_CONTENT } from "../erase.ts";

const root = new URL("../", import.meta.url).pathname;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "tests" || f === "fixtures" || f === "node_modules" ? [] : files(p);
    return /\.(ts|sql)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}
const tables = new Set<string>();
for (const f of files(root)) for (const m of readFileSync(f, "utf8").matchAll(/CREATE TABLE IF NOT EXISTS\s+"?(engine_[a-z_]+)"?/g)) if (!m[1]!.endsWith("_rekey")) tables.add(m[1]!); // a table a migration builds and renames is not one that stays

test("every engine table is either content with a way to erase it or listed with the reason it holds none", () => {
  const undecided = [...tables].filter((t) => !(t in CONTENT) && !(t in NO_CONTENT)).sort();
  assert.deepEqual(undecided, [], "decide these in modules/engine/erase.ts: do they hold words of a chat, a tool result, or a summary or digest of them?");
});

test("no table is both, every entry names a table the module creates, and every content entry says how it is erased", () => {
  assert.deepEqual(Object.keys(CONTENT).filter((t) => t in NO_CONTENT), []);
  assert.deepEqual([...Object.keys(CONTENT), ...Object.keys(NO_CONTENT)].filter((t) => !tables.has(t)).sort(), [], "an entry for a table that does not exist");
  for (const [t, e] of Object.entries(CONTENT)) assert.ok(e.conversation || e.message || e.chat, `${t} has no way to be erased`);
  for (const [t, why] of Object.entries(NO_CONTENT)) assert.ok(why.length > 1, `${t} needs a reason`);
  assert.ok(tables.size > 50, "the scan found the tables");
});
