// Each test process builds its own page. A shared folder let one copy of the code run another copy\x27s screen.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { closeBrowser, openSurface } from "./browser.ts";

test("the page a test opens is in a folder of this process\x27s own", async () => {
  const s = await openSurface("shell");
  try {
    const own = pathToFileURL(path.join(os.tmpdir(), "v2-harness-" + process.pid + "-")).href;
    assert.ok(s.page.url().startsWith(own), s.page.url().split("?")[0]);
  } finally {
    await s.close();
    await closeBrowser();
  }
});
