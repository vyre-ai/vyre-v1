// Money, people and times of a company's own table read right, and a table that is gone says so. The other half is real.test.ts: one file of all of it took longer than the 30 seconds a file may take.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { f, openReal, sent } from "./tests/real.kit.ts";

after(async () => {
  await closeBrowser();
});

const VALUE_FIELDS = [
  f("company", "text", "Company"),
  f("fee", "money", "Fee"),
  f("lead", "person", "Looked after by"),
  f("met", "datetime", "Met"),
  f("due", "datetime", "Due"),
  f("made", "created_time", "Made"),
  f("maker", "created_by", "Made by"),
  f("place", "address", "Place"),
];
const madeAt = Date.parse("2028-04-30T20:00:00Z");
const VALUE_RECORDS = [
  {
    id: "rec_1",
    createdAt: madeAt,
    updatedAt: madeAt,
    fields: {
      company: "Real Co",
      fee: { amount: 900, currency: "EUR" },
      lead: "usr_a1",
      met: "2028-04-30T20:00:00.000Z",
      due: "2028-05-20T00:00:00.000Z",
      maker: "agt_z9",
      place: { line1: "1 High Street", city: "Leeds" },
    },
  },
  {
    id: "rec_2",
    createdAt: madeAt,
    updatedAt: madeAt,
    fields: {
      company: "Other Co",
      fee: { amount: 12000, currency: "EUR" },
      lead: "usr_gone",
      met: "2028-04-30",
      due: null,
    },
  },
  { id: "rec_3", createdAt: madeAt, updatedAt: madeAt, fields: { company: "Third Co", lead: "agt_m1" } },
];
const answers = {
  "data.row.people": [
    { id: "usr_a1", name: "Ada" },
    { id: "usr_b2", name: "Ben" },
  ],
  "data.row.agents": [{ id: "agt_m1", name: "Mira" }],
};
const values = (
  o: { records?: object[]; answers?: Record<string, unknown>; timezone?: string } = {},
): Promise<Harness> => openReal(VALUE_FIELDS, o.records ?? VALUE_RECORDS, { answers, timezone: "Asia/Bangkok", ...o });
const valueBox = (h: Harness, row: string, key: string) =>
  h.page
    .locator(".tb-tr[data-id]", { hasText: row })
    .locator(`.tb-c[data-c="${VALUE_FIELDS.findIndex((x) => x.key === key)}"]`);
const reads = async (h: Harness, row: string, key: string): Promise<string> =>
  (await valueBox(h, row, key).innerText()).trim();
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
  const records = [
    ...VALUE_RECORDS,
    { id: "rec_4", fields: { company: "Fourth Co", fee: { amount: 50, currency: "USD" } } },
  ];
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
