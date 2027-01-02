// The email designs list on Templates, with the host door stubbed: New email and a row open the designer, and the list is read again after it closes.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("without the designer door the section is not shown", async () => {
  const s = await openSurface("templates", { size: { width: 390, height: 844 } });
  await s.waitFor(".tp-list");
  assert.equal(await s.page.evaluate(() => document.querySelector(".tp-mail") === null), true);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
