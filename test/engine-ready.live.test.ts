// What a first request needs is there when the server answers. A script asked for right after a start was told "Scripts cannot run here" (Beta 31, 31 Dec 2026): the engine was built by the first call or a timer, both after the server listened.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptHolder } from "../agent/src/tools/script.ts";
import { boot, seededDir } from "./support/live.ts";

test("script support is switched on by the time the server has started", async () => {
  const d = await boot(seededDir(), null);
  try {
    assert.ok(scriptHolder.host, "bound before the first request can arrive");
  } finally {
    await d.stop();
  }
});
