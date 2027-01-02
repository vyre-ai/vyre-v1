// Websites in a real browser, on its sample: narrow, both themes, keyboard.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const wide = "Math.max(document.documentElement.scrollWidth, ...Array.from(document.querySelectorAll(\".v2-sites, .v2-sites *\"), (e) => e.getBoundingClientRect().right))";

for (const theme of ["light", "dark"] as const) {
  test(`420 wide, ${theme}: list, one website and the new one fit, and the keyboard reaches them`, async () => {
    const s = await openSurface("sites", { view: "", theme, size: { width: 420, height: 800 } });
    await s.waitFor("[data-a=open]");
    assert.ok((await s.page.evaluate<number>(wide)) <= 420);
    await s.press("[data-a=open]", "Enter");
    await s.waitFor("[data-a=password]");
    await s.waitFor("[data-a=adddomain]");
    await s.waitFor("[data-a=addenv]");
    await s.waitFor("[data-a=dbdownload]");
    await s.press("[data-a=dbask]", "Enter");
    await s.waitFor("[data-in=dbName]");
    assert.ok((await s.page.evaluate<number>(wide)) <= 420);
    await s.press("[data-a=back]", "Escape");
    await s.waitFor("[data-a=new]");
    await s.press("[data-a=new]", "Enter");
    await s.waitFor("[data-pick]");
    assert.ok((await s.page.evaluate<number>(wide)) <= 420);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}

test("typing keeps the caret, and adding a domain shows what to set", async () => {
  const s = await openSurface("sites", { view: "" });
  await s.waitFor("[data-a=open]");
  await s.click("[data-a=open]");
  await s.waitFor("[data-in=domain]");
  await s.click("[data-in=domain]");
  for (const k of ["a", "b", "c"]) await s.press("[data-in=domain]", k);
  assert.equal(await s.page.evaluate("document.activeElement.value"), "abc");
  await s.fill("[data-in=domain]", "shop.harbor.example");
  await s.click("[data-a=adddomain]");
  await s.waitFor(".ws-records");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
