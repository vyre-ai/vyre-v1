// Share, Rename and Move are on the file page itself, under its name. Rename is typed there and can be taken back.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";
import { actsHtml } from "./file-name.ts";
import { fileOf } from "./live.ts";

after(async () => {
  await closeBrowser();
});

test("a file page shows Share, Rename and Move, and Share opens the Share window in one press", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  assert.deepEqual(await h.page.locator(".fa [data-a]").allTextContents(), ["Share", "Rename", "Move"]);
  await h.page.locator(`.fa [data-a="shareask"]`).click();
  await h.page.waitForSelector("dialog[open]");
  assert.equal(await h.page.locator("dialog h2").textContent(), "Share Intake notes");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("Rename is typed under the name, is sent for this file, and Undo puts the old name back", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  await h.page.locator(`[data-a="renameask"]`).click();
  await h.page.locator("[data-rename]").fill("Intake, final");
  await h.page.keyboard.press("Enter");
  await h.page.getByText("Intake notes is now Intake, final.").waitFor();
  assert.equal(await h.page.locator(".hs .fn").textContent(), "Intake, final");
  await h.page.locator(".shn button").click();
  await h.page.getByText("It is Intake notes again.").waitFor();
  const sent = (await h.acts()).filter((a) => a.a === "file.rename").map((a) => a.input);
  assert.deepEqual(sent, [{ file: "gdoc", name: "Intake, final" }, { file: "gdoc", name: "Intake notes" }]);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("Escape leaves the name as it was, and Move lists the folders", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  await h.page.locator(`[data-a="renameask"]`).click();
  await h.page.locator("[data-rename]").fill("Something else");
  await h.page.keyboard.press("Escape");
  assert.equal(await h.page.locator("[data-rename]").count(), 0);
  await h.page.locator(`.fa [data-a="moveask"]`).click();
  await h.page.locator(`[aria-label="Move to"]`).waitFor();
  assert.equal((await h.acts()).filter((a) => a.a === "file.rename").length, 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("somebody who may only read is offered Share, not Rename or Move", () => {
  const vd = { file: { fileId: "f1", folderId: "d1", name: "a.txt", kind: "text", size: 1, updatedAt: 1, updatedBy: "u" }, text: "a" };
  assert.equal(fileOf({ ...vd, canChange: false }).readOnly, true);
  assert.equal(fileOf({ ...vd, canChange: true }).readOnly, undefined);
  assert.equal(fileOf(vd).readOnly, undefined);
  const acts = actsHtml(undefined, true);
  assert.match(acts, /shareask/);
  assert.doesNotMatch(acts, /renameask|moveask/);
});

test("the Move list closes with Escape and by pressing Move again", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  const move = h.page.locator(`.fa [data-a="moveask"]`);
  const list = h.page.locator(`[aria-label="Move to"]`);
  await move.click();
  await list.waitFor();
  await h.page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  await move.click();
  await list.waitFor();
  await move.click();
  await list.waitFor({ state: "detached" });
  assert.deepEqual(h.errors, []);
  await h.close();
});
