// The choices of a choice column can be renamed and added to from its menu. A record keeps its choice when the choice gets a new name.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser } from "../library/test-compat.ts";
import { maps } from "./live.ts";
import { f, openReal, sent } from "./tests/real-open.ts";

after(async () => {
  await closeBrowser();
});

const FIELDS = [f("company", "text", "Company"), { ...f("kind", "choice", "Kind"), options: { mergeable: true, choices: [{ key: "new", title: "New", colour: "red" }, "old"] } }];
const RECORDS = [{ id: "rec_1", fields: { company: "Ada", kind: "new" } }, { id: "rec_2", fields: { company: "Ben", kind: "old" } }];

test("Edit choices renames and adds, keeps what records hold, and says why it will not save", async () => {
  const h = await openReal(FIELDS, RECORDS, {});
  const reads = async (row: string): Promise<string> => (await h.page.locator(".tb-tr[data-id]", { hasText: row }).locator('.tb-c[data-c="1"]').innerText()).trim();
  const open = async (): Promise<void> => {
    await h.page.locator('.tb-hm[data-c="1"]').click();
    await h.page.locator('.tb-mi[data-k="colchoices"]').click();
  };
  const names = h.page.locator("[data-a=colch]");
  await open();
  assert.deepEqual(await names.evaluateAll((all) => all.map((x) => (x as HTMLInputElement).value)), ["New", "old"]);
  await names.nth(1).fill("new");
  await h.page.locator("[data-a=colok]").click();
  await h.page.getByText("Two choices are both called new.").waitFor();
  assert.equal((await sent(h)).filter((x) => x.a === "data.column-choices").length, 0);
  await names.nth(0).fill("Fresh lead");
  await names.nth(1).fill("Old");
  await h.page.locator("[data-a=colchadd]").fill("Lost, Old");
  await h.page.locator("[data-a=colchadd]").press("Enter");
  await h.page.getByText("Saved the choices of Kind.").waitFor();
  const input = (await sent(h)).find((x) => x.a === "data.column-choices")!.i as { id: string };
  assert.deepEqual((maps.act!["data.column-choices"]!.input!(input) as { ops: unknown[] }).ops, [
    { op: "field.update", type: input.id, field: "kind", def: { options: { mergeable: true, choices: [{ key: "new", title: "Fresh lead", colour: "red" }, { key: "old", title: "Old" }, { key: "lost", title: "Lost" }] } } },
  ]);
  assert.equal(await reads("Ada"), "Fresh lead");
  assert.equal(await reads("Ben"), "Old");
  await h.close();
});
