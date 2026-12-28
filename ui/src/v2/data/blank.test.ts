// A table whose read is lost says so inside the panel, and Try again or the connection coming back reads it again.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

// While window.__lost is set every read fails, as with a dropped connection.
const lose = (h: Harness, on: boolean): Promise<unknown> => h.page.evaluate(`window.__lost = ${on}`);
const go = (h: Harness, next: object): Promise<unknown> => h.page.evaluate(`window.__v2.surface.update(${JSON.stringify(next)})`);
const again = (h: Harness) => h.page.getByRole("button", { name: "Try again" });
const inside = async (h: Harness): Promise<void> => {
  const panel = await h.page.locator(".v2-data").boundingBox();
  const button = await again(h).boundingBox();
  assert.ok(panel && button && button.y >= panel.y && button.y + button.height <= panel.y + panel.height, JSON.stringify({ panel, button }));
};

test("a table that can not be read on the way from another says so, and Try again reads it", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.ready();
  await h.page.evaluate("(() => { const p = window.__v2.provider; const get = p.get.bind(p); p.get = (q, i) => window.__lost ? Promise.reject(new Error('lost')) : get(q, i); })()");
  await lose(h, true);
  await go(h, { id: "leads" });
  await again(h).waitFor();
  await inside(h);
  assert.equal(await h.page.locator(".dt-pane table, .dt-pane .dt-td").count(), 0, "the table from before is gone");
  await go(h, { theme: "dark" });
  await again(h).click();
  await again(h).waitFor();
  await lose(h, false);
  // a press anywhere on the panel must not leave the table remembered as empty
  await h.page.locator(".dt-blank p").click();
  await again(h).click();
  await h.page.locator(".dt-blank").waitFor({ state: "detached" });
  const text = await h.page.locator(".v2-data").innerText();
  assert.match(text, /[1-9]\d* of \d+ leads/);
  assert.doesNotMatch(text, /Nothing here yet/);
});

test("the connection coming back reads it once, without a press", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.ready();
  await h.page.evaluate("(() => { const p = window.__v2.provider; const get = p.get.bind(p); p.get = (q, i) => window.__lost ? Promise.reject(new Error('lost')) : get(q, i); })()");
  await lose(h, true);
  await go(h, { id: "leads" });
  await again(h).waitFor();
  await lose(h, false);
  await h.page.evaluate("window.dispatchEvent(new Event('online'))");
  await h.page.locator(".dt-blank").waitFor({ state: "detached" });
  assert.match(await h.page.locator(".v2-data").innerText(), /Leads/);
});

// The screen's own first read: the connection is already gone when it opens.
const FIRST_READ_LOST = `
  window.__lost = true;
  let state;
  Object.defineProperty(window, "__v2", { configurable: true, get: () => state, set: (s) => {
    state = s;
    let provider = null;
    Object.defineProperty(s, "provider", { get: () => provider, set: (made) => {
      const get = made.get.bind(made);
      made.get = (q, i) => window.__lost ? Promise.reject(new Error("lost")) : get(q, i);
      provider = made;
    } });
  } });
`;

test("a table whose first read is lost says so inside the panel, and Try again opens it", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.page.addInitScript(FIRST_READ_LOST);
  await h.page.reload();
  await again(h).waitFor();
  await inside(h);
  await lose(h, false);
  await again(h).click();
  await h.page.locator(".dt-blank").waitFor({ state: "detached" });
  assert.match(await h.page.locator(".v2-data").innerText(), /Customers/);
});

// A phone keeps one screen and only tells it the new address, with an empty view.
test("the list opens the table it is told, and goes back to the list", async () => {
  const h = await openSurface(import.meta.dirname, { view: "tables", size: { width: 390, height: 844 } });
  await h.ready();
  await go(h, { view: "", id: "leads" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor();
  await go(h, { view: "", id: "" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor({ state: "detached" });
  await go(h, { view: "", id: "leads" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor();
});

// A phone keeps one screen: a table that could not be read gives way to the list on Back, and pressing it again reads it.
test("on a phone, Back from a table that could not be read shows the list, and pressing it again reads it", async () => {
  const h = await openSurface(import.meta.dirname, { view: "tables", size: { width: 390, height: 844 } });
  await h.ready();
  await h.page.evaluate("(() => { const p = window.__v2.provider; const get = p.get.bind(p); p.get = (q, i) => window.__lost ? Promise.reject(new Error('lost')) : get(q, i); })()");
  await lose(h, true);
  await go(h, { view: "", id: "leads" });
  await again(h).waitFor();
  await go(h, { view: "", id: "" });
  assert.equal(await h.page.locator(".dt-blank").count(), 0, "the list is back");
  assert.match(await h.page.locator(".v2-data").innerText(), /Leads/);
  await lose(h, false);
  await go(h, { view: "", id: "leads" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor({ timeout: 5000 });
  assert.match(await h.page.locator(".v2-data").innerText(), /of \d+ leads/);
});
