// What the Forum tells its window's path, in a real browser on the sample.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const open = () => openSurface("forum", { now: "2026-12-17T09:00:00Z" });

test("the window's path is told which post is open, and pressing Forum goes back to the list", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("document.querySelector('[data-open=\\'pst_4\\']').click()");
  await s.waitFor(".f-rw.big");
  const said = async () => (await s.events()).filter((e) => e.action?.type === "crumbs").map((e) => (e.action!["steps"] as Array<{ name: string }>).map((x) => x.name));
  assert.deepEqual((await said()).at(-1), ["Post"]);
  await s.page.evaluate("window.__v2.surface.way('')");
  await s.waitFor("article.f-pt:nth-child(4)");
  assert.deepEqual((await said()).at(-1), []);
  await s.close();
});
