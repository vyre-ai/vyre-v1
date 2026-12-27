// A column of a table Vyre keeps, renamed, removed and brought back on the new Data page, checked on the server.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";
import { until } from "./support/mail-world.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("rename a column, remove it and undo, on a real server", { timeout: 100_000 }, async (t) => {
  const s = await session(t);
  if (!s) return;
  const { page, web } = s;
  try {
    await s.call("schema.apply", { ops: [{ op: "field.add", type: "contact", field: "added_tier", def: { type: "text", title: "Tier" } }], idempotencyKey: "col-add" });
    const { record } = await s.call("records.create", { type: "contact", fields: { name: "Andrea Lindahl", added_tier: "Gold level" }, idempotencyKey: "r-col" });
    const titled = async (title: string): Promise<boolean> => JSON.stringify(await s.call("schema.describe", { type: "contact" })).includes(`"title":"${title}"`);
    const value = async (): Promise<boolean> => JSON.stringify(await s.call("records.get", { type: "contact", recordId: record.id })).includes("Gold level");
    const menu = async (title: string, item: string): Promise<void> => {
      await page.getByRole("button", { name: `Menu for ${title}`, exact: true }).click({ timeout: 20_000 });
      await page.locator(`.tb-mi[data-k="${item}"]`).click({ timeout: 5_000 });
    };
    await page.goto(`${web.origin}/v2/w/data/contact`);

    await menu("Tier", "colname");
    await page.locator('[data-a="colin"]').fill("Level");
    await page.keyboard.press("Enter");
    await page.getByText("Tier is now called Level.").waitFor({ timeout: 15_000 });
    await until(async () => ((await titled("Level")) ? true : null), "the server has the new name");

    await menu("Level", "colgone");
    await page.getByText("go to Trash for 30 days", { exact: false }).waitFor({ timeout: 15_000 });
    await page.locator('[data-a="colok"]').click();
    await page.getByText("Removed the column Level.").waitFor({ timeout: 15_000 });
    assert.equal(await value(), false, "the value is out of the record");

    await page.locator('[data-a="colback"]').click();
    await page.getByText("Brought back the column Level.").waitFor({ timeout: 15_000 });
    await until(async () => ((await value()) ? true : null), "Undo brought the value back");

    await page.reload();
    await page.getByText("Gold level").first().waitFor({ timeout: 20_000 });
  } catch (e) {
    await page.screenshot({ path: "zz-pics/columns-failed.png" }).catch((x: unknown) => console.log(`no screenshot: ${String(x)}`));
    console.log("FAILED: " + (e as Error).message.slice(0, 900));
    throw e;
  } finally {
    await s.close();
  }
});
