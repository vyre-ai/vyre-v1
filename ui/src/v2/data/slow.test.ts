// A slow connection: what the person opened last is what they see, whichever answer comes first.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

// While window.__slow names a read, its answer waits in window.__hold until it is let go.
const holding = (slow: string): string => `
  window.__slow = ${JSON.stringify(slow)};
  window.__hold = {};
  let state;
  Object.defineProperty(window, "__v2", { configurable: true, get: () => state, set: (s) => {
    state = s;
    let provider = null;
    Object.defineProperty(s, "provider", { get: () => provider, set: (made) => {
      const get = made.get.bind(made);
      made.get = async (q, i) => {
        const what = q === "data.table.rows" ? i.id : q;
        const waits = window.__slow === "*" ? q === "data.table.rows" : window.__slow === what;
        if (waits) await new Promise((r) => { (window.__hold[what] ||= []).push(r); });
        return get(q, i);
      };
      provider = made;
    } });
  } });
`;
// Loading the page again only puts the holding script in. How long it takes is the machine's load, not something these tests are about, so it has a
// hang guard of its own and not the 4 s the page's presses have.
const loadAgain = (h: Harness): Promise<unknown> => h.page.reload({ timeout: 30_000 });
const start = async (at: { view: string; id?: string; phone?: true }, slow: string): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: at.view, ...(at.id ? { id: at.id } : {}), ...(at.phone ? { size: { width: 390, height: 844 } } : {}) });
  await h.page.addInitScript(holding(slow));
  await loadAgain(h);
  await h.page.waitForFunction(`(window.__hold[${JSON.stringify(slow)}] || []).length > 0`);
  return h;
};
const go = (h: Harness, next: object): Promise<unknown> => h.page.evaluate(`window.__v2.surface.update(${JSON.stringify(next)})`);
/** The slow answer comes in, and the next reads are quick. */
const arrive = (h: Harness, what: string): Promise<unknown> =>
  h.page.evaluate(`(() => { window.__slow = ""; window.__hold[${JSON.stringify(what)}].splice(0).forEach((f) => f()); return new Promise((r) => setTimeout(() => requestAnimationFrame(() => r(0)), 100)); })()`);
const text = (h: Harness): Promise<string> => h.page.locator(".v2-data").innerText();
const tabs = (h: Harness): Promise<number> => h.page.locator(".v2-data [data-a=tab]").count();
const held = (h: Harness, what: string): Promise<unknown> => h.page.waitForFunction(`(window.__hold[${JSON.stringify(what)}] || []).length > 0`);
const settle = (h: Harness): Promise<unknown> => h.page.evaluate("new Promise((r) => setTimeout(() => requestAnimationFrame(() => r(0)), 100))");
const release = (h: Harness, what: string): Promise<unknown> => h.page.evaluate(`(window.__hold[${JSON.stringify(what)}] || []).splice(0).forEach((f) => f())`);

test("phone: Back before the first table is there shows the list, and the same table opens when pressed", async () => {
  const h = await start({ view: "table", id: "leads", phone: true }, "leads");
  await go(h, { view: "", id: "" });
  await h.ready();
  assert.match(await text(h), /Leads/, "the list does not wait for the table");
  await arrive(h, "leads");
  assert.equal(await tabs(h), 0, "the late table does not take the list's place");
  await go(h, { view: "", id: "leads" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor({ timeout: 5000 });
  assert.match(await text(h), /of \d+ leads/);
});

test("computer: another table pressed while the first is still read stays on screen", async () => {
  const h = await start({ view: "table", id: "customers" }, "customers");
  await go(h, { id: "leads" });
  await h.ready();
  assert.match(await text(h), /of \d+ leads/, "it does not wait for the first");
  await arrive(h, "customers");
  assert.match(await text(h), /of \d+ leads/);
});

test("a table pressed before even the list of tables is there is the one that opens", async () => {
  const h = await start({ view: "table", id: "customers" }, "data.list");
  await go(h, { id: "leads" });
  await arrive(h, "data.list");
  await h.ready();
  assert.match(await text(h), /of \d+ leads/);
});

test("phone: Back told as the tables view alone, then the same table pressed, opens it", async () => {
  const h = await start({ view: "table", id: "leads", phone: true }, "leads");
  await go(h, { view: "tables" });
  await h.ready();
  assert.match(await text(h), /Leads/, "the list does not wait for the table");
  await arrive(h, "leads");
  assert.equal(await tabs(h), 0, "the late table does not take the list's place");
  await go(h, { id: "leads" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor({ timeout: 5000 });
  assert.match(await text(h), /of \d+ leads/);
});

test("phone: Back while a table pressed from the list is still read, then the same table opens when pressed again", async () => {
  const h = await openSurface(import.meta.dirname, { view: "tables", size: { width: 390, height: 844 } });
  await h.page.addInitScript(holding("leads"));
  await loadAgain(h);
  await h.ready();
  await go(h, { view: "", id: "leads" });
  await held(h, "leads");
  await go(h, { view: "", id: "" });
  await arrive(h, "leads");
  assert.equal(await tabs(h), 0, "the late table does not take the list's place");
  await go(h, { view: "", id: "leads" });
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor({ timeout: 5000 });
  assert.match(await text(h), /of \d+ leads/);
});

test("computer: two tables pressed one after the other, the second stays when the first answer comes last", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.page.addInitScript(holding(""));
  await loadAgain(h);
  await h.ready();
  await h.page.evaluate(`window.__slow = "*"`);
  await go(h, { id: "leads" });
  await held(h, "leads");
  await go(h, { id: "deals" });
  await held(h, "deals");
  await release(h, "deals");
  await settle(h);
  assert.match(await text(h), /of \d+ deals/, "the second table is open");
  await h.page.evaluate(`window.__slow = ""`);
  await release(h, "leads");
  await settle(h);
  assert.match(await text(h), /of \d+ deals/, "the first answer does not take its place");
});
