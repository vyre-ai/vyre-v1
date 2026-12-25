// A Google Doc and Sheet open with their content; what is typed goes to Google, one line or one cell, and nothing is claimed that did not happen.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { fileOf } from "./live.ts";
import { colName, googleLines } from "./file-google.ts";

const dir = import.meta.dirname;
const open = (id: string): Promise<Harness> => openSurface(dir, { view: "file", id });
const vd = (type: string, text: string, more: object = {}) => ({ file: { fileId: "f1", folderId: "d1", name: "x", kind: "google_native", mime: `application/vnd.google-apps.${type}`, size: 0, updatedAt: 1, updatedBy: "u" }, text, ...more });
const provider = { snapshot: { editVia: "provider_api" } };
const said = (h: Harness, words: string): Promise<unknown> => h.page.waitForFunction((w) => (document.querySelector(".cmp")?.textContent ?? "").includes(w), words);

after(async () => {
  await closeBrowser();
});

test("a Doc opens as its words, a Sheet as its cells, and only what Drive lets the person change can be typed in", () => {
  const doc = fileOf(vd("document", "# Scope\n\n1\\. First\n| a | b |\n|---|---|", provider));
  assert.equal(doc.kind, "doc");
  assert.equal(doc.google?.edit, true);
  assert.deepEqual(doc.google?.lines?.map((l) => l.text), ["Scope", "First", "a \u00b7 b"]);
  assert.equal(fileOf(vd("document", "hi", { ...provider, connected: { viewOnly: true } })).google?.edit, false);
  assert.equal(fileOf(vd("document", "hi")).google?.edit, false);
  const sheet = fileOf(vd("spreadsheet", "A,B\n1,2,3\n", provider));
  assert.equal(sheet.kind, "sheet");
  assert.deepEqual(sheet.sheet?.tabs[0]?.head, ["A", "B", ""]);
  assert.equal(fileOf(vd("presentation", ": H O F R P H", provider)).kind, "other", "slide words read as nonsense, so none are shown");
  assert.equal(fileOf(vd("form", "x")).kind, "other");
  assert.equal(fileOf(vd("document", "")).kind, "other");
});

test("an empty row in a one-column Sheet stays, so a typed cell goes to the row Google has", () => {
  const rows = (text: string): string[] | undefined => fileOf(vd("spreadsheet", text, provider)).sheet?.tabs[0]?.rows.map((r) => r.map((c) => c.v).join("|"));
  assert.deepEqual(rows("Call back\r\nMira\r\n\r\nSam\r\nDana"), ["Mira", "", "Sam", "Dana"]);
  assert.deepEqual(rows("a\n\nb\n"), ["", "b"]);
  assert.equal(fileOf(vd("spreadsheet", "\nTitle\n", provider)).sheet?.tabs[0]?.rows[0]?.[0]?.v, "Title");
});

test("a CSV or Excel file opens as a table to read, names its other sheets and says when rows are left out", () => {
  const file = (name: string, text: string, sheets?: { name: string; rows: number }[]) => fileOf({ file: { fileId: "f1", folderId: "d1", name, kind: "spreadsheet", size: 9, updatedAt: 1, updatedBy: "u" }, text, ...(sheets ? { sheets } : {}) });
  const csv = file("Leads.csv", "\uFEFFName,City\nDana,Austin\n");
  assert.equal(csv.kind, "sheet");
  assert.equal(csv.google, undefined);
  assert.deepEqual(csv.sheet?.tabs[0]?.head, ["Name", "City"]);
  assert.equal(csv.lead, "You can read it here.");
  assert.deepEqual(file("a.tsv", "a\tb,c\n").sheet?.tabs[0]?.head, ["a", "b,c"]);
  const big = file("Leads.xlsx", "n\n" + "1\n".repeat(500), [{ name: "Leads", rows: 900 }, { name: "Old", rows: 1 }]);
  assert.equal(big.sheet?.tabs[0]?.rows.length, 500);
  assert.equal(big.lead, "This is the first sheet. Also in this file: Old. Showing the first 500 rows of 900. You can read it here.");
  assert.equal(fileOf({ file: { fileId: "f1", folderId: "d1", name: "x.xls", kind: "spreadsheet", size: 9, updatedAt: 1, updatedBy: "u" } }).kind, "other");
});

test("columns are named past Z, and formatted lines are not typed into", () => {
  assert.deepEqual([0, 25, 26, 27].map(colName), ["A", "Z", "AA", "AB"]);
  assert.deepEqual(googleLines("plain\n**bold**\n[a](http://b)").map((l) => l.plain), [true, false, false]);
});

test("a changed line of a Doc goes to Google and the page says so", async () => {
  const h = await open("gdoc");
  await h.ready();
  const line = h.page.locator('[data-gl="1"]');
  await line.fill("Call within two hours");
  await line.press("Enter");
  await said(h, "Changed in Google Docs");
  const sent = (await h.acts()).filter((a) => a.a === "file.gline");
  assert.equal(sent.length, 1);
  const input = sent[0]!.input as { find: string; replace: string };
  assert.deepEqual([input.find, input.replace], ["Call within one day", "Call within two hours"]);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("words that stand twice in the Doc are not changed, since both would change", async () => {
  const h = await open("gdoc");
  await h.ready();
  const line = h.page.locator('[data-gl="2"]');
  await line.fill("Ask how they heard");
  await line.press("Enter");
  await said(h, "more than once");
  assert.equal((await h.acts()).filter((a) => a.a === "file.gline").length, 0);
  assert.equal(await line.innerText(), "Ask who sent them");
  await h.close();
});

test("a changed cell of a Sheet goes to Google with its own address", async () => {
  const h = await open("gsheet");
  await h.ready();
  const cell = h.page.locator('[data-gr="3"][data-gc="1"]');
  assert.equal(await cell.innerText(), "Boise");
  await cell.fill("Denver");
  await cell.press("Enter");
  await said(h, "Changed in Google Sheets");
  const sent = (await h.acts()).filter((a) => a.a === "file.gcell").map((a) => a.input as { range: string; value: string });
  assert.deepEqual(sent.map((i) => `${i.range}=${i.value}`), ["B3=Denver"]);
  await h.close();
});
