// A screen says something was done only after the server said yes. Here the server refuses every action.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";

const dir = import.meta.dirname;
after(closeBrowser);
const open = async (o: Parameters<typeof openSurface>[1]): Promise<Harness> => {
  const h = await openSurface(dir, o);
  await h.ready();
  h.page.setDefaultTimeout(4000);
  await h.page.evaluate(() => {
    const w = window as unknown as { __v2: { provider: { act(a: string): Promise<unknown> } } };
    w.__v2.provider.act = () => Promise.reject(new Error("refused"));
  });
  return h;
};
const all = (h: Harness): Promise<string> => h.page.locator(".v2").innerText();
const said = async (h: Harness): Promise<string> => {
  await h.page.waitForFunction(() => document.querySelector(".v2")?.textContent?.includes("can not be done here yet"));
  return all(h);
};

test("bringing a change back: it is not shown as brought back", async () => {
  const h = await open({ view: "mounts" });
  await h.page.locator('[data-a="chg"]').first().click();
  await h.page.locator('[data-a="cback"]').first().click();
  assert.ok(!(await said(h)).includes("Brought back."));
  await h.close();
});

test("saving a view: it is not said to be saved", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.page.locator("input[data-a=find]").fill("Plan is Team");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-sent");
  await h.page.locator("input[data-a=find]").blur();
  await h.page.locator('[data-a="sv"]').click();
  await h.page.locator('[data-a="svname"]').press("Enter");
  assert.ok(!(await said(h)).includes("Saved as"));
  assert.equal(await h.page.locator('[data-a="svname"]').count(), 1);
  await h.close();
});

test("moving a synced table: it is not said to have moved", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.page.locator('[data-a="where"]').click();
  await h.page.locator('[data-a="move"]').click();
  assert.ok(!(await said(h)).includes("Moved."));
  await h.close();
});

test("opening the source: nothing is said to be opening", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.page.locator('[data-a="src"]').click();
  assert.ok(!(await said(h)).includes("Opening Customers 2026"));
  await h.close();
});

test("a note: it is not said to be kept, and the words stay", async () => {
  const h = await open({ view: "table", id: "notes" });
  const box = h.page.locator('input[data-a="dadd"]');
  await box.fill("call the bank on Monday");
  await box.press("Enter");
  assert.ok(!(await said(h)).includes("Kept in Notes"));
  assert.equal(await box.inputValue(), "call the bank on Monday");
  await h.close();
});

test("Do not contact: a name the server did not take is not said to be on the list", async () => {
  const h = await open({ view: "table", id: "dnc" });
  const box = h.page.locator('input[data-a="dadd"]');
  await box.fill("Pat Doe unsubscribed");
  await box.press("Enter");
  assert.ok(!(await said(h)).includes("Every send checks it first."));
  assert.equal(await box.inputValue(), "Pat Doe unsubscribed");
  await h.close();
});
