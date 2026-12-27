// The cells of a CSV are changed on its own page: Edit, type in the grid, Save. Only what was typed changes.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";
import { fileOf } from "./live.ts";

after(async () => {
  await closeBrowser();
});

type Page = Awaited<ReturnType<typeof openSurface>>;
const open = async (): Promise<Page> => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "roster" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  await h.page.getByTestId("vwg-cell-1-1").waitFor();
  return h;
};
const type = async (h: Page, cell: string, words: string) => {
  await h.page.getByTestId(cell).dblclick();
  await h.page.getByTestId("vwg-editor").fill(words);
};
const writes = async (h: Page) => (await h.acts()).filter((a) => a.a === "file.write").map((a) => a.input as { file: string; base: number; content: { base64: string } });
const words = (w: { content: { base64: string } }) => Buffer.from(w.content.base64, "base64").toString("utf8");
const theirs = (h: Page, base: number) => h.page.evaluate((base) => void Object.assign(globalThis, { __theirs: { text: "id,name,seats\n007,Owen,4\n", base } }), base);

test("Save writes the typed cell into the same file, and leaves 007 as 007", async () => {
  const h = await open();
  await type(h, "vwg-cell-1-1", "Ada King");
  await h.page.getByTestId("vwg-editor").press("Enter");
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Saved roster.csv.").waitFor();
  const sent = await writes(h);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]!.file, sent[0]!.base], ["roster", 2]);
  assert.equal(words(sent[0]!), "id,name,seats\n007,Ada King,4\n008,Bea,12\n");
  assert.equal(await h.page.getByTestId("vwg").count(), 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("A cell still being typed in is saved too", async () => {
  const h = await open();
  await type(h, "vwg-cell-2-2", "0013");
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Saved roster.csv.").waitFor();
  assert.equal(words((await writes(h))[0]!), "id,name,seats\n007,Ada,4\n008,Bea,0013\n");
  await h.close();
});

test("Cancel sends nothing, and Edit after it starts from the file", async () => {
  const h = await open();
  await type(h, "vwg-cell-1-1", "Nobody");
  await h.page.getByTestId("vwg-editor").press("Enter");
  await h.page.locator(`[data-a="editno"]`).click();
  assert.equal(await h.page.getByTestId("vwg").count(), 0);
  await h.page.locator(`[data-a="editask"]`).click();
  assert.equal(await h.page.getByTestId("vwg-cell-1-1").textContent(), "Ada");
  assert.deepEqual(await writes(h), []);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("A newer version refuses the Save: theirs is shown, the typed cell stays, the person chooses", async () => {
  const h = await open();
  await type(h, "vwg-cell-1-1", "Mine");
  await h.page.getByTestId("vwg-editor").press("Enter");
  await theirs(h, 3);
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Somebody saved this file after you started. Nothing was written.", { exact: false }).waitFor();
  await h.page.locator(`[data-a="editmine"]`).waitFor();
  assert.equal(await h.page.getByTestId("vwg-cell-1-1").textContent(), "Mine");
  await h.page.getByText("Owen").waitFor();
  assert.equal((await writes(h)).length, 1);
  await h.page.locator(`[data-a="editmine"]`).click();
  await h.page.getByText("Saved roster.csv.").waitFor();
  assert.equal((await writes(h))[1]!.base, 3);
  await h.close();
});

test("Undo writes the opened file back onto the version the Save made", async () => {
  const h = await open();
  await type(h, "vwg-cell-1-1", "Mine");
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Saved roster.csv.").waitFor();
  await h.page.getByRole("button", { name: "Undo" }).click();
  await h.page.getByText("roster.csv is as it was.").waitFor();
  const sent = await writes(h);
  assert.equal(sent[1]!.base, 3);
  assert.equal(words(sent[1]!), "id,name,seats\n007,Ada,4\n008,Bea,12\n");
  await h.close();
});

test("Edit is offered for Excel and CSV this person may change, and nothing else", () => {
  const file = { fileId: "f1", folderId: "d1", name: "a.xlsx", kind: "spreadsheet", size: 100, version: 4, updatedAt: 1, updatedBy: "u" };
  assert.deepEqual(fileOf({ file, canEdit: true }).cells, { base: 4 });
  assert.equal(fileOf({ file, canEdit: false }).cells, undefined);
  assert.equal(fileOf({ file: { ...file, name: "a.ods" }, canEdit: true }).cells, undefined);
  assert.equal(fileOf({ file: { ...file, size: 500_000_000 }, canEdit: true }).cells, undefined);
});
