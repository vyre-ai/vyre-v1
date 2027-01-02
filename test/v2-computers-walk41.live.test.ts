// The faults of the Beta 41 walk, as a person meets them: the main computer is not "Offline", the + opens the add steps, and Settings leads to the internet address.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";

test("Compute Manager's plus opens the add steps, and Settings leads to the internet address", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, shot }) => {
    const why = async (e: unknown): Promise<never> => { await shot("walk41-failed"); return assert.fail(`${String(e)} on screen: ${(await page.locator("body").innerText()).slice(0, 1200)}`); };
    await page.goto(`${origin}/v2/w/computers`);
    await page.locator("[data-k=add]").click().catch(why);
    await page.getByText("Any Linux computer or Mac that stays on").waitFor().catch(why);
    await page.getByText("Any Linux computer or Mac that stays on").scrollIntoViewIfNeeded();
    await shot("walk41-plus");
    // the window is open already: the plus still answers a second press
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.locator("[data-k=add]").click().catch(why);
    await page.getByText("Any Linux computer or Mac that stays on").waitFor().catch(why);
    const text = await page.locator("body").innerText();
    assert.doesNotMatch(text, /the main computer\. Offline/);
    await page.getByRole("button", { name: "set it in Compute Manager" }).click().catch(why);
    await page.getByRole("button", { name: "Set an internet address" }).scrollIntoViewIfNeeded().catch(why);
    await shot("walk41-internet");
    // one name for each computer: what is typed in Compute Manager is what Settings calls it
    await page.getByRole("button", { name: "Rename" }).click().catch(why);
    await page.getByRole("textbox", { name: "Name of this computer" }).fill("Front desk");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Rename" }).waitFor().catch(why);
    await page.goto(`${origin}/v2/w/computers`);
    await page.locator("[data-k=add]").click().catch(why);
    await page.getByText(/Front desk\s*, the main computer\./).first().waitFor().catch(why);
    await page.getByText(/Front desk\s*, the main computer\./).first().scrollIntoViewIfNeeded();
    await shot("walk41-name");
  });
});
