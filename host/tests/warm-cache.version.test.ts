// The desktop app's warm-up names its cache folder by its own version (VYRE_CACHE_VERSION). Split from warm-cache.standalone.test.ts: each run imports the whole daemon on a
// cold compile cache, and one file held the 30 s cap alone with four runs (it was cut off on a busy runner).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runWarm, walk } from "./warm-cache.rig.ts";

test(
  "the desktop app names the cache folder by its own version (VYRE_CACHE_VERSION), whatever VYRE_VERSION says",
  { timeout: 180_000 },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-warm-ver-"));
    const data = path.join(root, "data");
    const cwd = path.join(root, "cwd");
    fs.mkdirSync(cwd, { recursive: true });
    try {
      const env = {
        VYRE_WARM_STANDALONE: "1",
        VYRE_DATA_DIR: data,
        VYRE_VERSION: "ignored",
        VYRE_CACHE_VERSION: "2.0.0-app",
        HOME: root,
        USERPROFILE: root,
      };
      assert.equal(await runWarm(env, cwd), 0, "ends by itself with status 0");
      assert.ok(
        walk(path.join(data, "compile-cache", "2.0.0-app")).length > 0,
        "its folder is named by VYRE_CACHE_VERSION",
      );
      assert.ok(!fs.existsSync(path.join(data, "compile-cache", "ignored")));
      assert.deepEqual(
        walk(data).filter((f) => !f.startsWith(`compile-cache${path.sep}`)),
        [],
        "nothing outside the cache folders",
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
