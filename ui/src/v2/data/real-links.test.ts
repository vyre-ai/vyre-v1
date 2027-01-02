// A column that points to another record reads as that record's name, never as the code the server keeps.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import type { Harness } from "../library/test-compat.ts";
import { f, openReal, sent } from "./tests/real-open.ts";

after(async () => {
  await closeBrowser();
});

const FIELDS = [f("company", "text", "Company"), { ...f("firm", "relation", "Firm"), options: { target: "firms" } }];
const urn = (id: string) => ({ urn: `vyre://acme/firms/${id}` });
const RECORDS = [
  { id: "rec_1", fields: { company: "Ada", firm: [urn("firm_1"), urn("firm_2")] } },
  { id: "rec_2", fields: { company: "Ben", firm: "firm_2" } },
  { id: "rec_3", fields: { company: "Cat", firm: urn("firm_hidden") } },
  { id: "rec_4", fields: { company: "Zed", firm: [] } },
];
const firms = { types: [{ key: "firms", title: "Firm", plural: "Firms", titleField: "name", fields: [f("size", "number", "Size"), f("name", "text", "Name")] }] };
const answers = {
  "data.table.def:firms": maps.get!["data.table.def"]!.out!(firms, { id: "firms" }),
  "data.table.rows:firms": maps.get!["data.table.rows"]!.out!({ rows: [{ id: "firm_1", fields: { name: "North & Co", size: 4 } }, { id: "firm_2", fields: { name: "South Ltd", size: 9 } }] }, { id: "firms" }),
};

test("a linked record shows by name, one that can not be seen says so, and no cell shows a code", async () => {
  const h = await openReal(FIELDS, RECORDS, { answers });
  const reads = async (row: string): Promise<string> => (await h.page.locator(".tb-tr[data-id]", { hasText: row }).locator('.tb-c[data-c="1"]').innerText()).trim();
  assert.equal(await reads("Ada"), "North & Co, South Ltd");
  assert.equal(await reads("Ben"), "South Ltd");
  assert.equal(await reads("Cat"), "Another record");
  assert.match(await reads("Zed"), /^(–|-|—)?$/);
  assert.doesNotMatch(await h.page.locator(".v2-data").innerText(), /firm_|vyre:|\[object/);
  await h.close();
});

const FIRMS = { "data.list": [{ id: "firms", name: "Firms", where: "", rows: "2", users: [], st: "" }] };
const sentOf = async (h: Harness, a: string): Promise<Array<Record<string, unknown>>> => (await sent(h)).filter((x) => x.a === a).map((x) => x.i as Record<string, unknown>);

test("a link cell opens a list to tick, and each press links or unlinks one record", async () => {
  const h = await openReal(FIELDS, RECORDS, { answers });
  const cell = h.page.locator(".tb-tr[data-id]", { hasText: "Ben" }).locator(`.tb-c[data-c="1"]`);
  await cell.click();
  await cell.click();
  const option = (name: string) => h.page.getByRole("option", { name });
  assert.equal(await option("South Ltd").getAttribute("aria-selected"), "true");
  assert.equal(await option("North & Co").getAttribute("aria-selected"), "false");
  await option("North & Co").click();
  assert.equal(await option("North & Co").getAttribute("aria-selected"), "true");
  await option("South Ltd").click();
  assert.equal(await option("South Ltd").getAttribute("aria-selected"), "false");
  assert.deepEqual((await sentOf(h, "data.link")).map((i) => [i["rowId"], i["key"], i["toId"], i["unlink"]]), [["rec_2", "firm", "firm_1", false], ["rec_2", "firm", "firm_2", true]]);
  await h.page.keyboard.press("Escape");
  assert.equal((await cell.innerText()).trim(), "North & Co");
  assert.equal(await h.page.getByRole("option").count(), 0);
  await h.close();
});

test("a link column is added by picking which table it points to", async () => {
  const h = await openReal(FIELDS, RECORDS, { answers: { ...answers, ...FIRMS } });
  await h.page.getByRole("button", { name: "Add a column" }).click();
  await h.page.getByLabel("Kind of column").selectOption("link");
  await h.page.getByLabel("The table it links to").selectOption("firms");
  await h.page.getByLabel("Name the new column").fill("Partner");
  await h.page.getByLabel("Name the new column").press("Enter");
  const [added] = await sentOf(h, "data.add-column");
  assert.equal(added?.["kind"], "link");
  assert.equal(added?.["to"], "firms");
  assert.equal(added?.["inverseTitle"], "Customers");
  const op = (maps.act!["data.add-column"]!.input!(added) as { ops: unknown[] }).ops[0];
  assert.deepEqual(op, { op: "relation.add", type: "customers", field: "added_partner", def: { to: "firms", inverse: "added_customers_partner", title: "Partner", inverseTitle: "Customers" } });
  // the new column offers the same list at once
  const cell = h.page.locator(".tb-tr[data-id]", { hasText: "Ada" }).locator(`.tb-c[data-c="2"]`);
  await cell.click();
  await cell.click();
  await h.page.getByRole("option", { name: "South Ltd" }).click();
  assert.equal((await sentOf(h, "data.link")).at(-1)?.["key"], "added_partner");
  await h.close();
});
