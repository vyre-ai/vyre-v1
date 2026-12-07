// The compile-cache warm-up run alone for an update (VYRE_WARM_STANDALONE; scripts/install/linux/vyre-server prewarm_cache). Split from warm-cache.test.ts: each run imports the whole daemon on a
// cold compile cache, and one file held the 30 s cap alone with four runs (it was cut off on a busy runner).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runWarm, walk } from "./warm-cache.rig.ts";

// An update runs the warm-up alone in a throwaway container of the new release, before the server is stopped.
test(
  "run alone for an update (VYRE_WARM_STANDALONE), the warm-up fills the cache folder main.ts will select for the version, leaves another version's folder alone, and ends by itself",
  { timeout: 180_000 },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-warm-sa-"));
    const data = path.join(root, "data");
    const cwd = path.join(root, "cwd");
    const other = path.join(data, "compile-cache", "1.0.0");
    for (const d of [cwd, other]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(other, "old"), "the running server's cache");
    try {
      const env = {
        VYRE_WARM_STANDALONE: "1",
        VYRE_DATA_DIR: data,
        VYRE_VERSION: "1.1.0",
        HOME: root,
        USERPROFILE: root,
      };
      assert.equal(await runWarm(env, cwd), 0, "ends by itself with status 0");
      const mine = path.join(data, "compile-cache", "1.1.0");
      assert.ok(fs.existsSync(mine) && walk(mine).length > 0, "the cache folder of this version holds a cache");
      assert.equal(
        fs.readFileSync(path.join(other, "old"), "utf8"),
        "the running server's cache",
        "another version's folder is untouched",
      );
      assert.equal(await runWarm(env, cwd), 0, "run again, on a folder that holds a cache already");
      assert.ok(walk(mine).length > 0, "it still holds one");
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
