// Guard: what stops a release.
import test from "node:test";
import assert from "node:assert/strict";
import { gate } from "./lib/gate.mjs";

const lists = { paths: [/^lib\/letter-/], add: new Set(["lib/tests/named.test.ts"]) };
const of = (file: string, text: string | null = 'import x from "../x.ts";') => gate(file, text, lists);

test("guard, listed, guard-paths, same-on-every-account and walks block", () => {
  assert.equal(of("modules/vault/tests/a.test.ts").blocks, true);
  assert.equal(of("lib/tests/a.test.ts", 'test("a guest cannot read it", f)').blocks, true);
  assert.equal(of("lib/tests/named.test.ts").blocks, true);
  assert.equal(of("lib/tests/a.test.ts", 'import x from "../letter-check.ts";').why, "guard-paths");
  assert.equal(of("agent/tests/engine.steering.test.ts").blocks, true);
  assert.equal(of("test/first-hour.walk.live.test.ts").why, "walk");
});

test("a test that can not be placed or read blocks", () => {
  assert.equal(of("lib/tests/a.test.ts", null).blocks, true);
  assert.equal(of("lib/tests/a.test.ts", "").blocks, true);
});

test("inner pieces, screens, speed and server tests that are no walk wait for the night", () => {
  for (const f of ["lib/tests/a.test.ts", "ui/src/v2/a.test.ts", "perf/a.test.ts", "test/room.live.test.ts"]) assert.equal(of(f).blocks, false, f);
});
