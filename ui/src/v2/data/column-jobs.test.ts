// Renaming and removing a column in Data: what is asked first, what is sent, what changes on screen, and who is offered it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

after(closeBrowser);

const table = async (): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "leads" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  return h;
};
const heads = (h: Harness): Promise<string[]> => h.page.locator(".tb-hm[data-c]").evaluateAll((all) => all.map((b) => b.parentElement?.textContent?.trim() ?? ""));
const pickFrom = async (h: Harness, column: number, item: string): Promise<void> => {
  await h.page.locator(`.tb-hm[data-c="${column}"]`).click();
  await h.page.locator(`.tb-mi[data-k="${item}"]`).click();
};
const sent = async (h: Harness, name: string): Promise<Array<Record<string, unknown>>> => (await h.acts()).filter((a) => a.a === name).map((a) => a.input as Record<string, unknown>);
const said = (h: Harness, words: RegExp): Promise<unknown> => h.page.waitForFunction((src) => new RegExp(src).test(document.querySelector(".dt-saved")?.textContent ?? ""), words.source);

test("Rename sends the new name and the column heading changes", async () => {
  const h = await table();
  const was = (await heads(h))[1]!;
  await pickFrom(h, 1, "colname");
  await h.page.locator('[data-a="colin"]').fill("Tier");
  await h.page.keyboard.press("Enter");
  await said(h, /is now called Tier/);
  assert.equal((await sent(h, "data.column-rename"))[0]!["title"], "Tier");
  assert.ok((await heads(h)).some((x) => x.includes("Tier")), `${was} should now read Tier`);
  await h.close();
});

test("Remove says how much would go, removes after the yes, and Undo brings it back", async () => {
  const h = await table();
  const before = await heads(h);
  await pickFrom(h, 1, "colgone");
  await h.page.waitForSelector('[data-a="colok"]');
  assert.match(await h.page.locator(".dt-fxs").innerText(), /3 values go to Trash for 30 days/);
  assert.deepEqual(await sent(h, "data.column-remove"), [], "nothing is removed before the yes");
  await h.page.locator('[data-a="colok"]').click();
  await said(h, /Removed the column/);
  const [gone] = await sent(h, "data.column-remove");
  assert.deepEqual([gone!["previewToken"], gone!["confirm"]], ["t", ["i0"]]);
  assert.equal((await heads(h)).length, before.length - 1);
  await h.page.locator('[data-a="colback"]').click();
  await said(h, /Brought back the column/);
  assert.equal((await sent(h, "data.column-restore"))[0]!["key"], gone!["key"]);
  assert.deepEqual(await heads(h), before);
  await h.close();
});

test("Cancel removes nothing, and the name column has no Remove", async () => {
  const h = await table();
  await pickFrom(h, 1, "colgone");
  await h.page.locator('[data-a="colno"]').click();
  assert.deepEqual(await sent(h, "data.column-remove"), []);
  await h.page.locator('.tb-hm[data-c="0"]').click();
  assert.equal(await h.page.locator('.tb-mi[data-k="colgone"]').count(), 0);
  assert.equal(await h.page.locator('.tb-mi[data-k="colname"]').count(), 1);
  await h.close();
});

test("somebody who may not change tables is offered neither", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "leads" });
  await h.ready();
  await h.page.evaluate(() => (window as unknown as { __v2: { surface: { update(n: unknown): void } } }).__v2.surface.update({ may: () => false }));
  await h.page.waitForSelector(".tb-tr[data-id]");
  await h.page.locator('.tb-hm[data-c="1"]').click();
  assert.equal(await h.page.locator('.tb-mi[data-k="colname"], .tb-mi[data-k="colgone"]').count(), 0);
  await h.close();
});
