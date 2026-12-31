// A company's own table, read through the live maps, shows and takes only what is really in it: nothing of the drawing's Customers table, even when it has the same name.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { box, lastValue, live, sent, type } from "./tests/real.kit.ts";

after(async () => {
  await closeBrowser();
});

test("a real table called Customers has nothing of the drawn one", async () => {
  const h = await live();
  const text = await h.page.locator(".v2-data").innerText();
  assert.match(text, /Real Co/);
  assert.doesNotMatch(text, /Quiet Team accounts|Google|HubSpot|Open the|of 5/);
  assert.equal(await h.page.locator(".tb-c.hot").count(), 0, "a status is not marked for not being Paid");
  await h.close();
});

test("a number is kept as it was typed, below zero, with decimals and past five, and the words say no more than Saved", async () => {
  const h = await live();
  await type(h, "seats", "-2.125");
  await h.page.waitForSelector(".dt-fs");
  assert.match(await h.page.locator(".dt-fs").innerText(), /^Saved\.\s*(Undo)?$/);
  assert.equal(await lastValue(h), -2.125);
  await type(h, "rating", "9");
  await h.page.waitForFunction("window.__sent.length === 2");
  assert.equal(await lastValue(h), 9);
  await h.close();
});

test("a choice offers what the table holds, not the people and plans of the drawing", async () => {
  const h = await live();
  await box(h, "owner").click();
  await box(h, "owner").click();
  const list = h.page.locator(".tb-opt");
  await list.first().waitFor();
  assert.deepEqual(await list.allInnerTexts(), ["north", "south"]);
  await h.page.keyboard.press("Escape");
  await box(h, "plan").click();
  await box(h, "plan").click();
  await list.first().waitFor();
  assert.deepEqual(await list.allInnerTexts(), ["gold", "silver"]);
  await h.close();
});

test("a day without a year is this year's or the next one, whatever the year is", async () => {
  const h = await live();
  await type(h, "renew", "3 Jun");
  await h.page.waitForFunction("window.__sent.length === 1");
  assert.equal(await lastValue(h), "2028-06-03");
  assert.match(await box(h, "renew").innerText(), /^3 Jun$/);
  await h.close();
});

test("where a synced table lives says only what is known, and offers nothing that does not work", async () => {
  const h = await live({ syncedFrom: "Acme CRM" });
  const head = await h.page.locator(".dt-hd").innerText();
  assert.match(head, /Acme CRM/);
  assert.doesNotMatch(head, /Current|Open the/);
  await h.page.locator('[data-a="where"]').click();
  assert.doesNotMatch(await h.page.locator(".dt-where").innerText(), /Vault|Move it|Current/);
  await h.close();
});

test("a filter can not be saved as a view that is gone at the next visit", async () => {
  const h = await live();
  await h.page.getByRole("button", { name: "Group by" }).click();
  await h.page.locator('[data-a="mpick"]').filter({ hasText: "Plan" }).first().click();
  const text = await h.page.locator(".v2-data").innerText();
  assert.match(text, /gold/);
  assert.doesNotMatch(text, /Save as a view/);
  await h.close();
});

test("the history of a value names the row, and says you for the person who typed", async () => {
  const h = await live();
  await type(h, "seats", "5");
  await h.page.waitForSelector(".dt-fs");
  await box(h, "seats").click({ button: "right" });
  const pop = h.page.locator(".tb-pop");
  await pop.waitFor();
  assert.doesNotMatch(await pop.innerText(), /Jordan|undefined/);
  await h.close();
});

test("Undo gives the old value back to the company, not only to the screen", async () => {
  const h = await live();
  await type(h, "seats", "5");
  await h.page.locator('[data-a="fundo"]').click();
  await h.page.waitForFunction("window.__sent.length === 2");
  const last = (await sent(h)).at(-1)!;
  assert.equal(last.a, "data.edit-cells");
  assert.deepEqual(
    last.i.cells?.map(({ key, value }) => ({ key, value })),
    [{ key: "seats", value: 4 }],
  );
  assert.equal((await box(h, "seats").innerText()).trim(), "4");
  // a value that was not there is taken away again
  await type(h, "added_remark", "Call first");
  await h.page.locator('[data-a="fundo"]').click();
  await h.page.waitForFunction("window.__sent.length === 4");
  assert.equal(await lastValue(h), null);
  await h.close();
});

test("no Undo is offered for a column that is already added to the company's table", async () => {
  const h = await live();
  await h.page.locator('[data-a="ncopen"]').click();
  await h.page.keyboard.type("Due day");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-fs");
  assert.match(await h.page.locator(".dt-fs").innerText(), /^Added the column Due day\./);
  assert.equal(await h.page.locator('[data-a="fundo"]').count(), 0);
  await h.close();
});
