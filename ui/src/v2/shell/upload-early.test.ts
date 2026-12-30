// A large file chosen in the bottom box goes up before Send, and taking it out deletes it.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());

test("the upload starts when the file is chosen, and the chip's cross deletes it", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({ reads: { "test.big": true } });
  try {
    const log = () => h.page.evaluate(() => window.__shell.log);
    await h.page.click('[data-act="plus"]');
    await h.page.waitForSelector(".x7-tray .v-chip");
    await h.page.waitForFunction(() => window.__shell.log.includes("put blob"));
    await h.page.click('.x7-tray [data-act="drop-file"]');
    await h.page.waitForFunction(() => window.__shell.log.some((l) => l.startsWith("files.place.uploadDrop")));
    assert.ok((await log()).includes('files.place.uploadDrop {"blobId":"blob1"}'));
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
});

test("a large file chosen for the Forum is not sent ahead: the Forum reads its own files", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({ reads: { "test.big": true } });
  try {
    await h.page.click('.x7-wall [data-act="open-tool"][data-k="forum"]');
    await h.page.click('[data-act="plus"]');
    await h.page.waitForSelector(".x7-tray .v-chip");
    assert.ok(!(await h.page.evaluate(() => window.__shell.log)).includes("put blob"));
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
});
