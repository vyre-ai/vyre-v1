// "Share it" on a file opens the Share window with that file's name, and a choice made there is sent for that file.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

test("Share it opens the Share window for this file and shares it", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  await h.page.locator('[data-a="place"]').click();
  await h.page.locator('.ch [data-a="shareask"]').click();
  await h.page.waitForSelector("dialog[open]");
  assert.equal(await h.page.locator("dialog h2").textContent(), "Share Intake notes");
  await h.page.locator('dialog [data-s="everyone"]').click();
  // a choice for everyone closes the window and says what happened
  await h.page.locator("dialog.v2-share").waitFor({ state: "detached" });
  await h.page.getByText("Intake notes is open to everyone in").first().waitFor();
  const sent = (await h.acts()).filter((a) => a.a === "share.add");
  assert.equal(sent.length, 1);
  assert.deepEqual((sent[0]!.input as { resource: unknown }).resource, { type: "file", id: "gdoc" });
  assert.deepEqual(h.errors, []);
  await h.close();
});
