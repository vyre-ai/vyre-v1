// Forms in a real browser, on its sample: narrow, both themes, keyboard.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const wide = "Math.max(document.documentElement.scrollWidth, ...Array.from(document.querySelectorAll(\".v2-forms, .v2-forms *\"), (e) => e.getBoundingClientRect().right))";

for (const theme of ["light", "dark"] as const) {
  test(`420 wide, ${theme}: list, one form and the new form fit, and the keyboard reaches them`, async () => {
    const s = await openSurface("forms", { view: "", theme, size: { width: 420, height: 800 } });
    await s.waitFor("[data-a=open]");
    assert.ok((await s.page.evaluate<number>(wide)) <= 420);
    await s.press("[data-a=open]", "Enter");
    await s.waitFor("[data-a=ask]");
    assert.ok((await s.page.evaluate<number>(wide)) <= 420);
    await s.press("[data-a=ask]", "Space");
    assert.equal(await s.count("[data-a=save][aria-disabled=false]"), 1);
    await s.press("[data-a=ask]", "Escape");
    await s.waitFor("[data-a=new]");
    await s.press("[data-a=new]", "Enter");
    await s.waitFor("select");
    assert.ok((await s.page.evaluate<number>(wide)) <= 420);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}

test("typing in the name and the search keeps the caret, and publishing shows the link", async () => {
  const s = await openSurface("forms", { view: "" });
  await s.waitFor("[data-a=open]");
  await s.page.click(".v2 [data-in=find]");
  for (const k of ["N", "e", "w"]) await s.press("[data-in=find]", k);
  assert.equal(await s.page.evaluate("document.activeElement.value"), "New");
  await s.fill("[data-in=find]", "");
  await s.click("[data-a=open]");
  await s.waitFor("[data-a=publish]");
  await s.click("[data-a=publish]");
  await s.waitFor("[data-a=copylink]");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
