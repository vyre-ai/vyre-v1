// A vault field in a real browser with a real pointer: the eye and copy buttons stay while the mouse travels to them, and a press on one never copies through the row.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./support/component-page.ts";

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { FieldLine } from "./apps/app/src/places/vault/itemenv/FieldLine.tsx";
const log = (window.log = []);
createRoot(document.getElementById("root")).render(h(FieldLine, {
  view: "env", fieldKey: "API_KEY", secret: true, hasValue: true, value: undefined,
  canSee: true, online: true, busy: false,
  onReveal: () => log.push("reveal"), onHide: () => log.push("hide"), onCopy: () => log.push("copy"),
}));
`;

const tools = `getComputedStyle(document.querySelector('[data-testid="env-reveal-API_KEY"]').parentElement).opacity`;

test("moving the mouse onto the eye keeps it there, and pressing it asks to reveal, not to copy", async (t) => {
  const page = await openPage(t, ENTRY);
  if (page === null) return;
  const line = page.locator('[data-testid="env-line-API_KEY"]');
  await line.waitFor();
  for (const button of ["reveal", "copy"]) {
    const row = (await line.boundingBox())!;
    await page.mouse.move(row.x + 20, row.y + row.height / 2, { steps: 5 });
    const at = (await page.locator(`[data-testid="env-${button}-API_KEY"]`).boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 25 });
    assert.equal(await page.evaluate(tools), "1", `${button}: the buttons are still there under the pointer`);
    await page.evaluate("window.log.length = 0");
    await page.mouse.down();
    await page.mouse.up();
    assert.deepEqual(await page.evaluate("window.log"), [button]);
  }
  await page.mouse.move(700, 500, { steps: 5 });
  assert.equal(await page.evaluate(tools), "0", "away from the row they are put away");
});

test("on a touch screen the buttons are there without any hover", async (t) => {
  const page = await openPage(t, ENTRY, { touch: true });
  if (page === null) return;
  await page.locator('[data-testid="env-line-API_KEY"]').waitFor();
  assert.equal(await page.evaluate(tools), "1");
  await page.locator('[data-testid="env-reveal-API_KEY"]').tap();
  assert.deepEqual(await page.evaluate("window.log"), ["reveal"]);
});

test("a press that starts on a button and slips off it copies nothing", async (t) => {
  const page = await openPage(t, ENTRY);
  if (page === null) return;
  const line = page.locator(`[data-testid="env-line-API_KEY"]`);
  await line.waitFor();
  for (const button of ["reveal", "copy"]) {
    await line.hover();
    const at = (await page.locator(`[data-testid="env-${button}-API_KEY"]`).boundingBox())!;
    for (const dx of [-60, -25, 25]) {
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.evaluate("window.log.length = 0");
      await page.mouse.down();
      await page.mouse.move(at.x + at.width / 2 + dx, at.y + at.height / 2, { steps: 8 });
      await page.mouse.up();
      assert.ok(!(await page.evaluate<string[]>("window.log")).includes("copy"), `${button} slipped by ${dx}`);
    }
  }
});

test("tabbing to the eye or the copy button shows them", async (t) => {
  const page = await openPage(t, ENTRY);
  if (page === null) return;
  await page.locator(`[data-testid="env-line-API_KEY"]`).waitFor();
  for (const want of ["", "env-reveal-API_KEY", "env-copy-API_KEY"]) {
    await page.keyboard.press("Tab");
    if (want) assert.equal(await page.evaluate("document.activeElement.dataset.testid"), want);
    assert.equal(await page.evaluate(tools), "1", want || "the field itself");
  }
  await page.evaluate("window.log.length = 0");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate("window.log"), ["copy"], "Enter on the field copies");
});
