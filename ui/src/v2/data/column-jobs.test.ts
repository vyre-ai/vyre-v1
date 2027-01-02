// Renaming and removing a column in Data: what is asked first, what is sent, what changes on screen, and who is offered it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import { colOf, lockedOf } from "./field-cols.ts";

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

test("A column removed earlier is listed where columns are added, and Bring back restores it", async () => {
  const h = await table();
  await h.page.locator('[data-a="ncopen"]').click();
  await h.page.waitForSelector('[data-a="ncback"]');
  assert.match(await h.page.locator(".dt-ncw").innerText(), /Removed columns\s+Old score · 3 values/);
  assert.equal(await h.page.locator('[data-a="ncback"]').count(), 1, "a column that is still here is not listed as removed");
  await h.page.locator('[data-a="ncback"]').click();
  await said(h, /Brought back the column Old score/);
  assert.deepEqual((await sent(h, "data.column-restore"))[0], { id: "leads", key: "old_score" });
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

test("a new column is the kind the person chose, not always words", async () => {
  const h = await table();
  await h.page.locator('[data-a="ncopen"]').click({ force: true });
  await h.page.locator('[data-a="ncty"]').selectOption({ label: "Yes or no" });
  await h.page.locator('[data-a="ncin"]').fill("Signed");
  await h.page.locator('[data-a="ncin"]').press("Enter");
  assert.equal((await sent(h, "data.add-column"))[0]!["kind"], "checkbox");
  assert.ok((await heads(h)).some((x) => x.includes("Signed")));
  await h.close();
});

test("the kind is what the server is told to make", () => {
  const ask = (i: object): string => (maps.act!["data.add-column"]!.input!(i) as { ops: Array<{ def: { type: string } }> }).ops[0]!.def.type;
  assert.equal(ask({ id: "leads", key: "added_signed", name: "Signed", kind: "number" }), "number");
  assert.equal(ask({ id: "leads", key: "added_note", name: "Note" }), "text");
});

test("the plus shows over the table and its box opens right under the column names", async () => {
  const h = await table();
  const box = async (sel: string) => (await h.page.locator(sel).first().boundingBox())!;
  const head = await box(".tb-hm[data-c]");
  await h.page.mouse.move(head.x + 5, head.y + 5);
  await h.page.waitForTimeout(250);
  const plus = await box('[data-a="ncopen"]');
  assert.ok(Math.abs(plus.y + plus.height / 2 - (head.y + head.height / 2)) < 20, "the plus is level with the column names");
  assert.equal(await h.page.locator('[data-a="ncopen"]').evaluate((e) => getComputedStyle(e).opacity), "1");
  await h.page.locator('[data-a="ncopen"]').click();
  const name = await box('[data-a="ncin"]');
  assert.ok(name.y - head.y < 80, `the box opens near the column names, not ${Math.round(name.y - head.y)} points below`);
  await h.close();
});

test("a choice column takes its choices with commas between, and a cell offers them", async () => {
  const h = await table();
  await h.page.locator('[data-a="ncopen"]').click({ force: true });
  await h.page.locator('[data-a="ncin"]').fill("Size");
  await h.page.locator('[data-a="ncty"]').selectOption({ label: "Choice" });
  await h.page.keyboard.press("Enter");
  assert.deepEqual(await sent(h, "data.add-column"), [], "a choice column with no choices is not added");
  await h.page.locator('[data-a="ncch"]').fill("Small, Large , small,");
  await h.page.locator('[data-a="ncch"]').press("Enter");
  assert.deepEqual((await sent(h, "data.add-column"))[0]!["choices"], [{ key: "small", title: "Small" }, { key: "large", title: "Large" }]);
  const at = (await h.page.locator(".tb-hm[data-c]").count()) - 1;
  const cell = h.page.locator(".tb-tr[data-id]").nth(0).locator(`.tb-c[data-c="${at}"]`);
  await cell.click();
  await cell.click();
  await h.page.waitForSelector(".tb-opts");
  assert.deepEqual(await h.page.locator(".tb-opt").allInnerTexts(), ["Small", "Large"]);
  await h.close();
});

test("the server is told the choices of a new choice column", () => {
  const ask = maps.act!["data.add-column"]!.input!({ id: "leads", key: "added_size", name: "Size", kind: "choice", choices: [{ key: "small", title: "Small" }] }) as { ops: Array<{ def: object }> };
  assert.deepEqual(ask.ops[0]!.def, { type: "choice", title: "Size", options: { choices: [{ key: "small", title: "Small" }] } });
});

test("a money column is added with its currency, and an amount typed into it is kept in that currency", async () => {
  const h = await table();
  await h.page.locator('[data-a="ncopen"]').click({ force: true });
  await h.page.locator('[data-a="ncin"]').fill("Fee");
  await h.page.locator('[data-a="ncty"]').selectOption({ label: "Money" });
  await h.page.locator('[data-a="nccur"]').selectOption("THB");
  await h.page.locator('[data-a="ncin"]').press("Enter");
  assert.equal((await sent(h, "data.add-column"))[0]!["currency"], "THB");
  const at = (await h.page.locator(".tb-hm[data-c]").count()) - 1;
  const cell = h.page.locator(".tb-tr[data-id]").nth(0).locator(`.tb-c[data-c="${at}"]`);
  await cell.click();
  await cell.click();
  await h.page.keyboard.type("1200");
  await h.page.keyboard.press("Enter");
  await h.page.waitForTimeout(300);
  const [edit] = await sent(h, "data.edit-cells");
  assert.deepEqual((edit!["cells"] as Array<{ value: unknown }>)[0]!.value, { amount: 1200, currency: "THB" });
  assert.match(await cell.innerText(), /THB\s*1,200/);
  await h.close();
});

test("the server is told the currency of a new money column, and a money column can be typed into", () => {
  const ask = maps.act!["data.add-column"]!.input!({ id: "leads", key: "added_fee", name: "Fee", kind: "money", currency: "THB" }) as { ops: Array<{ def: object }> };
  assert.deepEqual(ask.ops[0]!.def, { type: "money", title: "Fee", options: { currency: "THB" } });
  assert.deepEqual(lockedOf([{ key: "fee", type: "money", title: "Fee" }]), {});
  assert.equal(colOf({ key: "fee", type: "money", title: "Fee" }, false).unit, "USD");
});
