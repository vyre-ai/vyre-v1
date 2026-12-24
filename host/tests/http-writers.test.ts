// @nocache  (scans the modules' source)
// A module that writes through ctx.http must be on the list the daemon counts instead of refusing (host/src/daemon/http-writers.ts); every other module is enforced. A new module that writes
// fails here until it is listed, or until its writes are moved to capabilities that say they leave the Space.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HTTP_WRITER_MODULES } from "../src/daemon/http-writers.ts";

test("no module that writes through ctx.http is missing from the list, so every other module is enforced", () => {
  const r = spawnSync("node", [fileURLToPath(new URL("../../scripts/scan-http-writers.mjs", import.meta.url)), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()), []);
  assert.ok(HTTP_WRITER_MODULES.size > 5 && HTTP_WRITER_MODULES.size < 100, "the list was written");
});
