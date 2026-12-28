// The cut stops on an engine copy that is over seven days old while a newer one exists.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { type Listed, pinned, tooOld } from "./engine-age.ts";

const NOW = Date.parse("2026-12-28T00:00:00Z");
const ago = (days: number): string => new Date(NOW - days * 86_400_000).toISOString();
const listed = (ours: number, newest: number): Listed => ({ "dist-tags": { latest: "2.0" }, time: { "1.0": ago(ours), "2.0": ago(newest) } });

test("a copy over seven days old stops the cut when a newer one exists, and names it", () => {
  assert.equal(tooOld("claude", "1.0", listed(8, 1), NOW), "claude 1.0 came out 8 days ago, the newest is 2.0");
});

test("a copy of the last seven days goes out, and so does the newest one however old", () => {
  assert.equal(tooOld("claude", "1.0", listed(7, 1), NOW), "");
  assert.equal(tooOld("grok", "2.0", listed(90, 30), NOW), "");
  // a maker that takes its newest version back does not make ours old
  assert.equal(tooOld("codex", "1.0", listed(30, 40), NOW), "");
});

test("a list that does not say when a version came out stops the cut", () => {
  assert.match(tooOld("codex", "0.9", listed(1, 1), NOW), /does not say when/);
  assert.match(tooOld("codex", "1.0", {}, NOW), /does not say when/);
});

test("all three engines are read from the real pins file, and a file that names fewer stops the cut", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "../../modules/engine/engine-pins.ts"), "utf8");
  assert.deepEqual([...pinned(source).keys()].sort(), ["claude", "codex", "grok"]);
  assert.throws(() => pinned('program: "claude",\n version: "1.0",'), /codex, grok/);
});
