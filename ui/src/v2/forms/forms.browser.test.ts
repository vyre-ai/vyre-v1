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
    await s.waitFor("[data-pick]");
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

test("the app font, our own dropdown and the colour squares", async () => {
  const s = await openSurface("forms", { view: "" });
  await s.waitFor("[data-a=new]");
  assert.match(await s.page.evaluate<string>("getComputedStyle(document.querySelector(\".v2-forms h1\")).fontFamily"), /^-apple-system/);
  await s.click("[data-a=open]");
  await s.waitFor("[data-pick]");
  assert.equal(await s.count("select"), 0);
  const font = "[data-pick][data-in=\"d:font\"]";
  await s.press(font, "ArrowDown");
  await s.waitFor(".pk-pop [role=option]");
  await s.press(".pk-pop [aria-selected=true]", "ArrowDown");
  await s.press(".pk-pop button:focus", "Enter");
  assert.equal(await s.page.evaluate("document.activeElement.value"), "Inter, sans-serif");
  assert.equal(await s.count(".pk-pop"), 0);
  assert.equal(await s.count("[data-a=save][aria-disabled=false]"), 1);
  await s.press(font, "ArrowDown");
  await s.press(".pk-pop [aria-selected=true]", "Escape");
  assert.equal(await s.count(".pk-pop"), 0);
  assert.equal(await s.count("[data-pick]") > 0, true);
  await s.click(font);
  await s.waitFor(".pk-pop");
  await s.click("h1");
  assert.equal(await s.count(".pk-pop"), 0);
  await s.fill("#fm-accent", "#ff0000");
  assert.equal(await s.page.evaluate("document.querySelector(\"[data-a=\\\"c:accent\\\"]\").value"), "#ff0000");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
