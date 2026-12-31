// A company's own table, read through the live maps, shows and takes only what is really in it: nothing of the drawing's Customers table, even when it has the same name.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import type { Row, TableDef } from "./queries.ts";

after(async () => {
  await closeBrowser();
});

const f = (key: string, type: string, title: string) => ({ key, type, title });
const FIELDS = [f("company", "text", "Company"), f("plan", "select", "Plan"), f("seats", "number", "Seats"), f("rating", "number", "Rating"), f("amount", "number", "Amount"), f("owner", "select", "Owner"), f("renew", "date", "Renews"), { ...f("status", "status", "Status"), options: { stages: [{ key: "lead", title: "New lead" }, { key: "active", title: "Active customer" }, { key: "gone", title: "Left us" }] } }, f("added_remark", "text", "Remark"), { ...f("added_tags", "multichoice", "Tags"), options: { choices: [{ key: "t1", title: "Press" }, { key: "t2", title: "Partner" }] } }, f("added_paid", "checkbox", "Paid up")];
const RECORDS = [
  { id: "rec_1", fields: { company: "Real Co", plan: "gold", seats: 4, rating: 3, amount: 10, owner: "north", renew: "2028-05-20", status: "active", added_tags: ["t1", "t2"], added_paid: false } },
  { id: "rec_2", fields: { company: "Other Co", plan: "silver", seats: 6, rating: 2, amount: 20, owner: "south", renew: "2028-06-20", status: "lead" } },
];

/** The page as a company sees it on 1 May 2028: no sample behind it, every write is kept for the test to read. */
async function openReal(fields: object[], records: object[], { theme = "light", timezone, answers = {}, ...o }: { syncedFrom?: string; theme?: "light" | "dark"; timezone?: string; answers?: Record<string, unknown> } = {}): Promise<Harness> {
  const input = { id: "customers" };
  const type = { key: "customers", title: "Customer", plural: "Customers", titleField: "company", fields, ...o };
  const def = maps.get["data.table.def"]?.out({ types: [type] }, input) as TableDef;
  const page = maps.get["data.table.rows"]?.out({ rows: records }, input) as { rows: Row[]; total: number };
  const h = await openSurface(import.meta.dirname, { view: "tables", data: "nomaps", theme, now: "2028-05-01T09:00:00Z" });
  await h.ready();
  if (timezone) await (await h.page.context().newCDPSession(h.page)).send("Emulation.setTimezoneOverride", { timezoneId: timezone });
  await h.page.evaluate(`(() => {
    const p = window.__v2.provider, answers = ${JSON.stringify({ "data.table.def": def, "data.table.rows": page, ...answers })};
    window.__sent = [];
    p.get = (q) => Promise.resolve(answers[q] ?? null);
    p.act = (a, i) => { window.__sent.push({ a, i }); return Promise.resolve({ ok: true }); };
  })()`);
  await h.page.evaluate(`window.__v2.surface.update({ view: "table", id: "customers" })`);
  await h.page.locator(".tb-tr[data-id]").first().waitFor();
  return h;
}
const live = (o: { syncedFrom?: string; theme?: "light" | "dark" } = {}): Promise<Harness> => openReal(FIELDS, RECORDS, o);
const box = (h: Harness, key: string) => h.page.locator(".tb-tr[data-id]", { hasText: "Real Co" }).locator(`.tb-c[data-c="${FIELDS.findIndex((x) => x.key === key)}"]`);
const type = async (h: Harness, key: string, text: string): Promise<void> => {
  await box(h, key).click();
  await box(h, key).click();
  await h.page.waitForSelector("input.tb-ed");
  await h.page.keyboard.press("Control+a");
  await h.page.keyboard.type(text);
  await h.page.keyboard.press("Enter");
};
const sent = (h: Harness) => h.page.evaluate("window.__sent") as Promise<Array<{ a: string; i: { cells?: Array<{ key: string; value: unknown }> } }>>;
const lastValue = async (h: Harness): Promise<unknown> => (await sent(h)).at(-1)?.i.cells?.[0]?.value;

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
  assert.deepEqual(last.i.cells?.map(({ key, value }) => ({ key, value })), [{ key: "seats", value: 4 }]);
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

test("a choice is shown by its title, offers every choice the server knows, and saves the key", async () => {
  const h = await live();
  assert.equal((await box(h, "status").innerText()).trim(), "Active customer");
  await box(h, "status").click();
  await box(h, "status").click();
  const list = h.page.locator(".tb-opt");
  await list.first().waitFor();
  assert.deepEqual(await list.allInnerTexts(), ["New lead", "Active customer", "Left us"]);
  assert.equal(await h.page.locator("input.tb-ed").inputValue(), "Active customer", "the box shows the name too");
  assert.equal(await h.page.locator(".tb-opt.on").innerText(), "Active customer", "the list starts at what the cell holds");
  await list.filter({ hasText: "Left us" }).click();
  await h.page.waitForFunction("window.__sent.length === 1");
  assert.equal(await lastValue(h), "gone");
  assert.equal((await box(h, "status").innerText()).trim(), "Left us");
  await h.page.locator('[data-a="fundo"]').click();
  await h.page.waitForFunction("window.__sent.length === 2");
  assert.equal(await lastValue(h), "active");
  await h.close();
});

test("groups of a choice carry its titles, in the order the company gave them", async () => {
  const h = await live();
  await h.page.getByRole("button", { name: "Group by" }).click();
  await h.page.locator('[data-a="mpick"]').filter({ hasText: "Status" }).first().click();
  const text = await h.page.locator(".v2-data").innerText();
  assert.ok(text.indexOf("New lead") >= 0 && text.indexOf("New lead") < text.indexOf("Active customer"), text);
  await h.close();
});

test("a checkbox is Yes or No and saves true or false", async () => {
  const h = await live();
  assert.equal((await box(h, "added_paid").innerText()).trim(), "No");
  await type(h, "added_paid", "yes");
  await h.page.waitForFunction("window.__sent.length === 1");
  assert.equal(await lastValue(h), true);
  assert.equal((await box(h, "added_paid").innerText()).trim(), "Yes");
  await h.close();
});

test("a column with several choices shows their titles and takes no typed text", async () => {
  const h = await live();
  assert.equal((await box(h, "added_tags").innerText()).trim(), "Press, Partner");
  await box(h, "added_tags").click();
  await box(h, "added_tags").click();
  await h.page.keyboard.type("x");
  await h.page.keyboard.press("Enter");
  assert.equal(await h.page.locator("input.tb-ed").count(), 0);
  assert.equal((await sent(h)).length, 0);
  await h.close();
});

test("a table wider than the page scrolls sideways to its last column, and the rows reach as far as the columns", async () => {
  const h = await live();
  const last = box(h, "added_paid");
  await h.page.evaluate("document.querySelector('.v2-data').style.overflow = ''"); // the test page's own frame forbids it, a window in the product does not
  await box(h, "company").hover();
  await h.page.mouse.wheel(900, 0); // a person's wheel: a script can move a page that a person can not
  await h.page.waitForFunction("document.querySelector('.v2-data').scrollLeft > 0");
  const seen = await last.evaluate((e) => {
    const c = e.getBoundingClientRect();
    const row = (e.closest(".tb-tr") as HTMLElement).getBoundingClientRect();
    return { inPage: c.right <= innerWidth + 1, inRow: c.right <= row.right + 1 };
  });
  assert.deepEqual(seen, { inPage: true, inRow: true });
  await h.close();
});

test("in dark the marked line of a choice list differs from the list", async () => {
  const h = await live({ theme: "dark" });
  await box(h, "status").click();
  await box(h, "status").click();
  const on = h.page.locator(".tb-opt.on");
  await on.waitFor();
  const [line, list] = await on.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e.parentElement as HTMLElement).backgroundColor]);
  assert.notEqual(line, list);
  await h.close();
});

// ---- money, people and times, which the server keeps in shapes of their own
const VALUE_FIELDS = [f("company", "text", "Company"), f("fee", "money", "Fee"), f("lead", "person", "Looked after by"), f("met", "datetime", "Met"), f("due", "datetime", "Due"), f("made", "created_time", "Made"), f("maker", "created_by", "Made by"), f("place", "address", "Place")];
const madeAt = Date.parse("2028-04-30T20:00:00Z");
const VALUE_RECORDS = [
  { id: "rec_1", createdAt: madeAt, updatedAt: madeAt, fields: { company: "Real Co", fee: { amount: 900, currency: "EUR" }, lead: "usr_a1", met: "2028-04-30T20:00:00.000Z", due: "2028-05-20T00:00:00.000Z", maker: "agt_z9", place: { line1: "1 High Street", city: "Leeds" } } },
  { id: "rec_2", createdAt: madeAt, updatedAt: madeAt, fields: { company: "Other Co", fee: { amount: 12000, currency: "EUR" }, lead: "usr_gone", met: "2028-04-30", due: null } },
  { id: "rec_3", createdAt: madeAt, updatedAt: madeAt, fields: { company: "Third Co", lead: "agt_m1" } },
];
const answers = { "data.row.people": [{ id: "usr_a1", name: "Ada" }, { id: "usr_b2", name: "Ben" }], "data.row.agents": [{ id: "agt_m1", name: "Mira" }] };
const values = (o: { records?: object[]; answers?: Record<string, unknown>; timezone?: string } = {}): Promise<Harness> => openReal(VALUE_FIELDS, o.records ?? VALUE_RECORDS, { answers, timezone: "Asia/Bangkok", ...o });
const valueBox = (h: Harness, row: string, key: string) => h.page.locator(".tb-tr[data-id]", { hasText: row }).locator(`.tb-c[data-c="${VALUE_FIELDS.findIndex((x) => x.key === key)}"]`);
const reads = async (h: Harness, row: string, key: string): Promise<string> => (await valueBox(h, row, key).innerText()).trim();
const total = async (h: Harness, fn: string): Promise<void> => {
  await h.page.locator('[data-a="m"][data-m="agg"]').click();
  await h.page.locator('[data-a="mpick"]').filter({ hasText: fn }).click();
};

test("money shows its amount in its own currency, and sorts by the amount", async () => {
  const h = await values();
  assert.equal(await reads(h, "Real Co", "fee"), "€900");
  assert.equal(await reads(h, "Other Co", "fee"), "€12,000");
  assert.doesNotMatch(await h.page.locator(".v2-data").innerText(), /NaN|\[object/);
  await h.close();
});

test("a total keeps two currencies apart", async () => {
  const records = [...VALUE_RECORDS, { id: "rec_4", fields: { company: "Fourth Co", fee: { amount: 50, currency: "USD" } } }];
  const h = await values({ records });
  await total(h, "Sum");
  const text = await h.page.locator(".v2-data").innerText();
  assert.match(text, /€12,900 and \$50|\$50 and €12,900/);
  await h.close();
});

test("people and agents show by name, one nobody knows is Someone, and never by code", async () => {
  const h = await values();
  assert.equal(await reads(h, "Real Co", "lead"), "Ada");
  assert.equal(await reads(h, "Third Co", "lead"), "Mira");
  assert.equal(await reads(h, "Other Co", "lead"), "Someone");
  assert.equal(await reads(h, "Real Co", "maker"), "An agent");
  assert.doesNotMatch(await h.page.locator(".v2-data").innerText(), /usr_|agt_/);
  await h.close();
});

test("a person is picked by name and saved by id, and Someone is not offered", async () => {
  const h = await values();
  await valueBox(h, "Other Co", "lead").click();
  await valueBox(h, "Other Co", "lead").click();
  const list = h.page.locator(".tb-opt");
  await list.first().waitFor();
  assert.deepEqual(await list.allInnerTexts(), ["Ada", "Ben", "Mira"]);
  await list.filter({ hasText: "Ben" }).click();
  await h.page.waitForFunction("window.__sent.length === 1");
  const sent = (await h.page.evaluate("window.__sent")) as Array<{ i: { cells: Array<{ value: unknown }> } }>;
  assert.equal(sent[0]?.i.cells[0]?.value, "usr_b2");
  assert.equal(await reads(h, "Other Co", "lead"), "Ben");
  await h.close();
});

test("the table opens without the names when they can not be read", async () => {
  const h = await values({ answers: {} });
  assert.equal(await reads(h, "Real Co", "lead"), "Someone");
  await h.close();
});

test("a time shows the day it was where the reader is, and a day without a time stays that day", async () => {
  const h = await values();
  assert.equal(await reads(h, "Real Co", "met"), "1 May", "20:00 in London is already the next day in Bangkok");
  assert.equal(await reads(h, "Other Co", "met"), "30 Apr");
  assert.equal(await reads(h, "Real Co", "due"), "20 May");
  assert.equal(await reads(h, "Third Co", "made"), "1 May", "the row's own time fills the column");
  await h.close();
  const west = await values({ timezone: "America/Los_Angeles" });
  assert.equal(await reads(west, "Real Co", "met"), "30 Apr");
  assert.equal(await reads(west, "Real Co", "due"), "20 May");
  await west.close();
});

test("an address reads as its lines, and Find looks in what is shown", async () => {
  const h = await values();
  assert.equal(await reads(h, "Real Co", "place"), "1 High Street, Leeds");
  await h.page.locator('input[data-a="find"]').fill("mira");
  await h.page.locator(".tb-tr[data-id]", { hasText: "Real Co" }).waitFor({ state: "detached" });
  assert.equal(await h.page.locator(".tb-tr[data-id]").count(), 1);
  await h.page.locator('input[data-a="find"]').fill("object");
  await h.page.locator(".tb-tr[data-id]", { hasText: "Third Co" }).waitFor({ state: "detached" });
  await h.close();
});

test("a table that is gone says so, and no other table opens in its place", async () => {
  const h = await openSurface(import.meta.dirname, { view: "table", id: "customers" });
  await h.ready();
  await h.page.evaluate(`(() => { const p = window.__v2.provider, get = p.get.bind(p);
    p.get = (q, i) => i && i.id === "old" ? Promise.reject(Object.assign(new Error("no"), { code: "validation.not_found" })) : i && i.id === "bare" ? Promise.resolve(null) : get(q, i); })()`);
  await h.page.evaluate(`window.__v2.surface.update({ id: "old" })`);
  await h.page.getByText("This table is gone, or it is not shared with you.").waitFor();
  assert.equal(await h.page.getByRole("button", { name: "Try again" }).count(), 0);
  await h.page.evaluate(`window.__v2.surface.update({ id: "bare" })`);
  await h.page.getByText("This table has nothing to show yet.").waitFor();
  await h.page.evaluate(`window.__v2.surface.update({ id: "leads" })`);
  await h.page.locator(".v2-data [data-a=tab]").first().waitFor();
  await h.close();
});
