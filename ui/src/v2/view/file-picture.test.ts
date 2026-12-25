// A picture is drawn from its own bytes and says its own size; one that can not be drawn says so.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

const dir = import.meta.dirname;
const open = (id: string): Promise<Harness> => openSurface(dir, { view: "file", id });

after(async () => {
  await closeBrowser();
});

test("a picture that is only an address is read, drawn, and says its real size", async () => {
  const h = await open("photo");
  await h.ready();
  await h.page.waitForFunction(() => (document.querySelector(".zline")?.textContent ?? "").includes("Full size is 320 by 200."));
  assert.match((await h.page.locator(".imgk img").getAttribute("src")) ?? "", /^data:image\/svg\+xml;base64,/);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a picture that can not be drawn says so and offers Download, with no size made up", async () => {
  const h = await open("scan");
  await h.ready();
  await h.page.waitForSelector('[data-a="download"]');
  const said = (await h.page.locator(".oth").first().textContent()) ?? "";
  assert.ok(said.includes("This is a picture, 2 KB. Vyre can not show it here yet."), said);
  assert.equal(await h.page.locator(".zline").count(), 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});
