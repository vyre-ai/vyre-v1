// A column's privacy label can be set from its menu, and the add-column box lists what changed on the table lately.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import { f, openReal, sent } from "./tests/real-open.ts";

after(async () => {
  await closeBrowser();
});

const FIELDS = [f("company", "text", "Company"), { ...f("notes", "text", "Notes"), label: "confidential" }, f("city", "text", "City")];
const RECORDS = [{ id: "rec_1", fields: { company: "Ada", notes: "a", city: "b" } }];

test("Change label starts at the column's label and sends the one picked", async () => {
  const h = await openReal(FIELDS, RECORDS, {});
  await h.page.locator('.tb-hm[data-c="1"]').click();
  await h.page.locator('.tb-mi[data-k="collabel"]').click();
  const pick = h.page.locator("[data-a=collabel]");
  assert.equal(await pick.inputValue(), "confidential");
  await pick.selectOption("restricted");
  await h.page.locator("[data-a=colok]").click();
  await h.page.getByText("Notes is now restricted.").waitFor();
  const input = (await sent(h)).find((x) => x.a === "data.column-label")!.i as { id: string };
  assert.deepEqual(maps.act!["data.column-label"]!.input!(input), { type: input.id, field: "notes", label: "restricted" });
  await h.close();
});

test("the add-column box lists the latest changes, in the words the server keeps", async () => {
  const changes = maps.get!["data.type-changes"]!.out!({ changes: [{ changeId: "c1", at: Date.UTC(2028, 3, 30, 9), by: "usr_x", summary: "Add field City to Customer", destructive: false, types: ["customers"] }] }, { id: "customers" });
  const h = await openReal(FIELDS, RECORDS, { answers: { "data.type-changes": changes } });
  await h.page.getByRole("button", { name: "Add a column" }).click();
  await h.page.getByText("Recent changes").waitFor();
  await h.page.getByText("Add field City to Customer · Sun 30 Apr").waitFor();
  await h.close();
});

test("a column with no label of its own has its table's label", async () => {
  const h = await openReal(FIELDS, RECORDS, { label: "restricted" });
  await h.page.locator('.tb-hm[data-c="2"]').click();
  assert.equal(await h.page.locator('.tb-mi[data-k="colmail"]').count(), 0);
  await h.page.locator('.tb-mi[data-k="collabel"]').click();
  assert.equal(await h.page.locator("[data-a=collabel]").inputValue(), "restricted");
  await h.close();
});

test("making an emailed column private takes it out of emails first, and says so", async () => {
  const fields = [FIELDS[0]!, { ...f("notes", "text", "Notes"), label: "internal", options: { mergeable: true } }, FIELDS[2]!];
  const h = await openReal(fields, RECORDS, {});
  await h.page.locator('.tb-hm[data-c="1"]').click();
  await h.page.locator('.tb-mi[data-k="collabel"]').click();
  await h.page.locator("[data-a=collabel]").selectOption("restricted");
  await h.page.locator("[data-a=colok]").click();
  await h.page.getByText("Notes is now restricted, and is kept out of emails.").waitFor();
  assert.deepEqual((await sent(h)).map((x) => x.a).filter((a) => a.startsWith("data.column")), ["data.column-mail", "data.column-label"]);
  await h.page.locator('.tb-hm[data-c="1"]').click();
  assert.equal(await h.page.locator('.tb-mi[data-k="colmail"]').count(), 0);
  await h.close();
});
