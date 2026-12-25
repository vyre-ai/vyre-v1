// A new owner puts a key in the Vault on the 2.0 page: it is saved, stays hidden until they press Show, and is still there after a reload.
// Real server, real browser, the real Vault; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";

const VALUE = "walk-value-7f3a19c2d5";

test("a new owner saves a key in the Vault, sees it only after Show, and finds it again after a reload", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, ask, shot }) => {
    /** opens the one saved item and reads its value the way a person does */
    const showsKey = async (): Promise<void> => {
      await page.locator("[data-a=toggle]").filter({ hasText: "Imported .env" }).first().click();
      const show = page.locator("[data-a=show]");
      await show.waitFor();
      assert.equal((await page.content()).includes(VALUE), false, "the value is not on the page before Show");
      await show.click();
      await page.getByText(VALUE, { exact: true }).waitFor();
      assert.equal((await page.content()).includes(VALUE), true, "the same look finds the value once it is shown, so the look before Show was not blind");
    };

    await page.goto(`${origin}/v2`);
    await page.locator("[data-act=me]").click();
    await page.locator("[data-act=open-tool][data-k=skills]").filter({ visible: true }).first().click();
    await page.locator("[data-a=kind][data-k=vault]").filter({ visible: true }).first().click();
    await page.locator(".vt-page").filter({ visible: true }).waitFor();
    const box = page.locator("input.x7-field").filter({ visible: true });
    await box.fill(`WEATHER_API_KEY=${VALUE}`);
    await box.press("Enter");
    await page.locator("[data-a=addenv]").click();
    await page.getByText("Added 1 to the Vault").waitFor();
    await showsKey();
    await shot("key-1-saved");

    await page.goto(`${origin}/v2/w/vault`);
    await showsKey();
    await shot("key-2-after-reload");

    const items = (await ask<{ items: { name: string }[] }>("vault.items.list", {})).items;
    assert.deepEqual(items.map((i) => i.name), ["Imported .env"], "saved once");
    assert.equal(JSON.stringify(items).includes(VALUE), false, "the list never carries the value");
  });
});
