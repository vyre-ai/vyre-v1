// Export and Delete in Data: what is asked of the server, what is said, and what is offered to whom.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

after(closeBrowser);

const table = async (): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  return h;
};
const tick = async (h: Harness, ...rows: number[]): Promise<void> => {
  for (const n of rows) await h.page.locator(".tb-tr[data-id] input[type=checkbox]").nth(n).click();
  await h.page.waitForSelector(".dt-bulk");
};
const sent = async (h: Harness, name: string): Promise<Array<Record<string, unknown>>> => (await h.acts()).filter((a) => a.a === name).map((a) => a.input as Record<string, unknown>);
const said = (h: Harness, words: RegExp): Promise<unknown> => h.page.waitForFunction((src) => new RegExp(src).test(document.querySelector(".dt-saved")?.textContent ?? ""), words.source);
const count = (h: Harness): Promise<string> => h.page.locator(".dt-cnt").innerText();

test("Export makes a file of the whole table and opens it", async () => {
  const h = await table();
  await h.page.locator('[data-a="export"]').click();
  await said(h, /Saved every one of your customers as a CSV file in Files/);
  assert.deepEqual(await sent(h, "data.export"), [{ id: "customers" }]);
  await h.page.locator('[data-a="bfile"]').click();
  assert.ok((await h.log()).some((e) => e.kind === "open" && e.v["kind"] === "file" && e.v["id"] === "fil_export"));
  await h.close();
});

test("Export of ticked rows asks for those rows only", async () => {
  const h = await table();
  await tick(h, 0, 2);
  await h.page.locator('[data-a="bexport"]').click();
  await said(h, /Saved 2 customers as a CSV file/);
  const [one] = await sent(h, "data.export");
  assert.equal((one!["rowIds"] as string[]).length, 2);
  await h.close();
});

test("Delete asks first, deletes each ticked row, and Undo brings them back", async () => {
  const h = await table();
  const before = await count(h);
  await tick(h, 0, 1);
  await h.page.locator('[data-a="bdel"]').click();
  assert.match(await h.page.locator(".dt-bulk").innerText(), /Delete 2 customers\? You can undo it right after\./);
  assert.deepEqual(await sent(h, "data.delete-row"), [], "nothing is deleted before the yes");
  await h.page.locator('[data-a="bdelok"]').click();
  await said(h, /Deleted 2 customers\./);
  const gone = await sent(h, "data.delete-row");
  assert.equal(gone.length, 2);
  assert.notEqual(await count(h), before);
  await h.page.locator('[data-a="bback"]').click();
  await said(h, /Brought back 2 customers\./);
  assert.deepEqual((await sent(h, "data.restore-row")).map((x) => x["rowId"]).sort(), gone.map((x) => x["rowId"]).sort());
  assert.equal(await count(h), before);
  await h.close();
});

test("Cancel deletes nothing", async () => {
  const h = await table();
  await tick(h, 0);
  await h.page.locator('[data-a="bdel"]').click();
  await h.page.locator('[data-a="bdelno"]').click();
  assert.deepEqual(await sent(h, "data.delete-row"), []);
  assert.equal(await h.page.locator('[data-a="bdel"]').count(), 1);
  await h.close();
});

test("a row the server will not delete stays, and the reason is said", async () => {
  const h = await table();
  const before = await count(h);
  await h.page.evaluate(() => {
    const p = (window as unknown as { __v2: { provider: { act: unknown } } }).__v2.provider;
    p.act = () => Promise.reject(Object.assign(new Error("x"), { sentence: "A hold is on this record." }));
  });
  await tick(h, 0);
  await h.page.locator('[data-a="bdel"]').click();
  await h.page.locator('[data-a="bdelok"]').click();
  await said(h, /1 row could not be deleted\. A hold is on this record\./);
  assert.equal(await count(h), before);
  assert.equal(await h.page.locator('[data-a="bback"]').count(), 0);
  await h.close();
});

test("somebody without the right is offered neither", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.ready();
  await h.page.evaluate(() => (window as unknown as { __v2: { surface: { update(n: unknown): void } } }).__v2.surface.update({ may: () => false }));
  await h.page.waitForSelector(".tb-tr[data-id]");
  await h.page.waitForFunction(() => !document.querySelector('[data-a="export"]'));
  await tick(h, 0);
  assert.equal(await h.page.locator('[data-a="bexport"], [data-a="bdel"]').count(), 0);
  await h.close();
});
