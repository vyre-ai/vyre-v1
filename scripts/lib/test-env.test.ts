import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { testEnv } from "./test-env.mjs";
import { ownTmp } from "./own-tmp.mjs";

test("test files share the compiled code of the source, so one file does not pay again what the last one did", () => {
  const a = ownTmp(testEnv({}), "linux");
  const b = ownTmp(testEnv({}), "linux");
  try {
    assert.ok(a.env.NODE_COMPILE_CACHE, "a cache folder is set");
    assert.equal(a.env.NODE_COMPILE_CACHE, b.env.NODE_COMPILE_CACHE);
    assert.ok(!a.env.NODE_COMPILE_CACHE.startsWith(a.env.TMPDIR + path.sep), "it is not removed with one file\x27s own folder");
    assert.ok(a.env.NODE_COMPILE_CACHE.startsWith(os.tmpdir()));
  } finally {
    a.drop();
    b.drop();
  }
});

test("a cache folder somebody already chose is kept", () => {
  assert.equal(testEnv({ NODE_COMPILE_CACHE: "/x/cache" }).NODE_COMPILE_CACHE, "/x/cache");
});
