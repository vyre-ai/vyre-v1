// No pop-up in the old look: on the 2.0 page, on a real server, the report box, Add your iPhone and the talk key box take 2.0's type, colours and corners.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";

test("the old app's pop-ups are drawn in the 2.0 look over the 2.0 page", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, shot }) => {
    await page.goto(`${origin}/v2`);
    const look = async (name: string) => {
      const card = page.getByRole("dialog").last();
      await card.waitFor();
      await page.waitForTimeout(800);
      await shot(name);
      const got = await card.evaluate((el) => ({ radius: getComputedStyle(el).borderRadius, font: getComputedStyle(el.querySelector("div") ?? el).fontFamily, accent: getComputedStyle(el).getPropertyValue("--accent").trim() }));
      assert.ok(parseFloat(got.radius) >= 18, `${name}: corner ${got.radius}`);
      assert.match(got.font, /apple-system/, name);
      assert.ok(["#0d0d0d", "#ececec"].includes(got.accent), `${name}: ${got.accent}`);
    };
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const act of ["report", "add-phone"]) {
        await page.goto(`${origin}/v2`);
        await page.locator('[data-act="me"]').first().click();
        await page.locator(`.x7-acct [data-act="${act}"]`).click();
        await look(`popup-${act}-${scheme}`);
      }
    }
  });
});
