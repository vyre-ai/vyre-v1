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
        if (window.__slow === what) await new Promise((r) => { (window.__hold[what] ||= []).push(r); });
        return get(q, i);
      };
      provider = made;
    } });
  } });
`;
const start = async (at: { view: string; id?: string; phone?: true }, slow: string): Promise<Harness> => {
  const h = await openSurface(import.meta.dirname, { view: at.view, ...(at.id ? { id: at.id } : {}), ...(at.phone ? { size: { width: 390, height: 844 } } : {}) });
  await h.page.addInitScript(holding(slow));
  await h.page.reload();
  await h.page.waitForFunction(`(window.__hold[${JSON.stringify(slow)}] || []).length > 0`);
  return h;
};
const go = (h: Harness, next: object): Promise<unknown> => h.page.evaluate(`window.__v2.surface.update(${JSON.stringify(next)})`);
/** The slow answer comes in, and the next reads are quick. */
const arrive = (h: Harness, what: string): Promise<unknown> =>
  h.page.evaluate(`(() => { window.__slow = ""; window.__hold[${JSON.stringify(what)}].splice(0).forEach((f) => f()); return new Promise((r) => setTimeout(() => requestAnimationFrame(() => r(0)), 100)); })()`);
const text = (h: Harness): Promise<string> => h.page.locator(".v2-data").innerText();
const tabs = (h: Harness): Promise<number> => h.page.locator(".v2-data [data-a=tab]").count();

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
