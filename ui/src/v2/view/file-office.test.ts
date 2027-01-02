// A Word or PowerPoint file is changed on its own page: Edit, type on the page or slide, Save. It never goes to the old screens.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { closeBrowser, openSurface } from "../library/test-compat.ts";
import { makeDocx, makePptx, unzip } from "./office-fixtures.ts";
import { jobsFor } from "../more.ts";
import { fileOf } from "./live.ts";

after(async () => {
  await closeBrowser();
});

const FFLATE = path.join(import.meta.dirname, "../../../../apps/app/public/vendor/fflate/fflate.js");
type Sent = { file: string; base: number; content: { base64: string } };

const open = async (id: string, bytes: Buffer) => {
  const h = await openSurface(import.meta.dirname, { view: "file", id });
  await h.ready();
  await h.page.addScriptTag({ path: FFLATE });
  await h.page.evaluate((b) => void Object.assign(globalThis, { __office: b }), bytes.toString("base64"));
  await h.page.locator(`[data-a="editask"]`).click();
  return h;
};
const writes = async (h: Awaited<ReturnType<typeof open>>) => (await h.acts()).filter((a) => a.a === "file.write").map((a) => a.input as Sent);
const part = (w: Sent, name: string) => new TextDecoder().decode(unzip(Buffer.from(w.content.base64, "base64"))[name]);

for (const c of [
  { id: "letter", name: "plan.docx", bytes: makeDocx(), at: "vww", was: "Goals", part: "word/document.xml" },
  { id: "slides", name: "review.pptx", bytes: makePptx(), at: "vws", was: "Quarterly review", part: "ppt/slides/slide1.xml" },
]) {
  test(`${c.name}: Edit, type, Save writes the words into the same file, and Undo puts it back`, async () => {
    const h = await open(c.id, c.bytes);
    // typed by key over the selected words, as a person does
    await h.page.locator(`.xo [contenteditable="true"]`, { hasText: c.was }).first().selectText();
    await h.page.keyboard.type("Words typed here");
    await h.page.locator(`[data-a="editok"]`).click();
    await h.page.getByText(`Saved ${c.name}.`).waitFor();
    const [sent] = await writes(h);
    assert.deepEqual([sent!.file, sent!.base], [c.id, 2]);
    assert.match(part(sent!, c.part), /Words typed here/);
    assert.doesNotMatch(part(sent!, c.part), new RegExp(c.was));
    assert.equal(await h.page.locator(".xo").count(), 0);
    await h.page.getByRole("button", { name: "Undo" }).click();
    await h.page.getByText(`${c.name} is as it was.`).waitFor();
    const back = (await writes(h))[1]!;
    assert.equal(back.base, 3);
    assert.equal(back.content.base64, c.bytes.toString("base64"));
    assert.deepEqual(h.errors, []);
    await h.close();
  });

  test(`${c.name}: Cancel sends nothing`, async () => {
    const h = await open(c.id, c.bytes);
    await h.page.locator(`.xo [contenteditable="true"]`, { hasText: c.was }).first().fill("Never kept");
    await h.page.locator(`[data-a="editno"]`).click();
    assert.equal(await h.page.locator(".xo").count(), 0);
    assert.deepEqual(await writes(h), []);
    await h.close();
  });
}

// the browser may drop the marked pieces a line is drawn in and put plain words in their place
for (const c of [
  { id: "letter", bytes: makeDocx(), was: "Ship the release", part: "word/document.xml", how: "typed over a bulleted line" },
  { id: "letter", bytes: makeDocx(), was: "This plan covers", part: "word/document.xml", how: "typed over a line of several pieces" },
  { id: "slides", bytes: makePptx(), was: "Quarterly review", part: "ppt/slides/slide1.xml", how: "put in at once over a slide title" },
]) {
  test(`All the words of a line, ${c.how}, are what is saved`, async () => {
    const h = await open(c.id, c.bytes);
    await h.page.locator(`.xo [contenteditable="true"]`, { hasText: c.was }).first().selectText();
    if (c.id === "slides") await h.page.keyboard.insertText("Words typed here");
    else await h.page.keyboard.type("Words typed here");
    await h.page.locator(`[data-a="editok"]`).click();
    await h.page.getByText("Saved ", { exact: false }).waitFor();
    const [sent] = await writes(h);
    assert.match(part(sent!, c.part), /Words typed here/);
    assert.doesNotMatch(part(sent!, c.part), new RegExp(c.was));
    await h.close();
  });
}

test("Edit is offered for Word and PowerPoint this person may change, not for macro or old formats", () => {
  const file = { fileId: "f1", folderId: "d1", name: "a.docx", kind: "document", size: 100, version: 4, updatedAt: 1, updatedBy: "u" };
  assert.deepEqual(fileOf({ file, text: "a", canEdit: true }).office, { kind: "docx", base: 4 });
  assert.deepEqual(fileOf({ file: { ...file, name: "a.pptx", kind: "presentation" }, canEdit: true }).office, { kind: "pptx", base: 4 });
  assert.equal(fileOf({ file, text: "a", canEdit: false }).office, undefined);
  for (const name of ["a.docm", "a.pptm", "a.doc", "a.odt"]) assert.equal(fileOf({ file: { ...file, name }, text: "a", canEdit: true }).office, undefined, name);
  assert.equal(fileOf({ file: { ...file, size: 500_000_000 }, text: "a", canEdit: true }).office, undefined);
});

test("An agent's instructions are saved by the save that checks them; a warning asks once more", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "agentmd" });
  await h.ready();
  await h.page.locator(`[data-a="editask"]`).click();
  await h.page.locator("[data-edit]").fill("WARN me\n");
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Press Save again to save it anyway.", { exact: false }).waitFor();
  await h.page.locator(`[data-a="editok"]`).click();
  await h.page.getByText("Saved AGENT.md.").waitFor();
  const acts = (await h.acts()).filter((a) => a.a.startsWith("file."));
  assert.deepEqual(acts.map((a) => a.a), ["file.save", "file.save"]);
  assert.deepEqual(acts[1]!.input, { file: "agentmd", text: "WARN me\n", base: 2, acceptWarnings: true });
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("No file window offers the old page for editing", () => {
  assert.deepEqual(jobsFor({ kind: "file", surface: "file", id: "f1" }), []);
});
