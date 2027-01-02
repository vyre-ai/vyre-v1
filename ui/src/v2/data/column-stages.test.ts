// A status column's stages can be renamed and added to from its menu; what each stage asks for stays.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import { f, openReal, sent } from "./tests/real-open.ts";

after(async () => {
  await closeBrowser();
});

const STAGES = [{ key: "lead", title: "New lead" }, { key: "won", title: "Won", needToEnter: ["company"] }];
const FIELDS = [f("company", "text", "Company"), { ...f("status", "status", "Status"), options: { stagesOn: true, stages: STAGES } }];
const RECORDS = [{ id: "rec_1", fields: { company: "Ada", status: "won" } }];

test("Edit stages renames and adds, and keeps keys and what a stage asks for", async () => {
  const h = await openReal(FIELDS, RECORDS, {});
  await h.page.locator('.tb-hm[data-c="1"]').click();
  const item = h.page.locator('.tb-mi[data-k="colchoices"]');
  assert.equal((await item.innerText()).trim(), "Edit stages");
  await item.click();
  await h.page.getByRole("textbox", { name: "Name of stage 2" }).fill("Signed");
  await h.page.getByRole("textbox", { name: "Stages to add" }).fill("Lost");
  await h.page.locator("[data-a=colok]").click();
  await h.page.getByText("Saved the stages of Status.").waitFor();
  const input = (await sent(h)).find((x) => x.a === "data.column-choices")!.i as unknown as { options: unknown };
  assert.deepEqual(input.options, { stagesOn: true, stages: [STAGES[0], { ...STAGES[1], title: "Signed" }, { key: "lost", title: "Lost" }] });
  await h.close();
});

test("a Stages column is added with its stages, and a cell offers them in order", async () => {
  const h = await openReal(FIELDS, RECORDS, {});
  await h.page.locator("[data-a=ncopen]").click({ force: true });
  await h.page.locator("[data-a=ncin]").fill("Matter stage");
  await h.page.locator("[data-a=ncty]").selectOption({ label: "Stages" });
  await h.page.getByRole("textbox", { name: "The stages" }).fill("Intake, Engaged, Closed");
  await h.page.getByRole("textbox", { name: "The stages" }).press("Enter");
  const want = [{ key: "intake", title: "Intake" }, { key: "engaged", title: "Engaged" }, { key: "closed", title: "Closed" }];
  const asked = (await sent(h)).find((x) => x.a === "data.add-column")!.i as unknown as Record<string, unknown>;
  assert.equal(asked["kind"], "status");
  assert.deepEqual(asked["choices"], want);
  const ask = maps.act!["data.add-column"]!.input!(asked) as { ops: Array<{ def: object }> };
  assert.deepEqual(ask.ops[0]!.def, { type: "status", title: "Matter stage", options: { stages: want } });
  const at = (await h.page.locator(".tb-hm[data-c]").count()) - 1;
  const cell = h.page.locator(".tb-tr[data-id]").nth(0).locator(`.tb-c[data-c="${at}"]`);
  await cell.click();
  await cell.click();
  await h.page.waitForSelector(".tb-opts");
  assert.deepEqual(await h.page.locator(".tb-opt").allInnerTexts(), ["Intake", "Engaged", "Closed"]);
  await h.page.locator(`.tb-hm[data-c="${at}"]`).click();
  assert.equal((await h.page.locator(`.tb-mi[data-k="colchoices"]`).innerText()).trim(), "Edit stages");
  await h.close();
});
