// A column that points to another record reads as that record's name, never as the code the server keeps.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import { f, openReal } from "./tests/real-open.ts";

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
