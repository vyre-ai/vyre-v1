import { test } from "node:test";
import assert from "node:assert/strict";
import { pagesOf, slidesOf } from "./file-words.ts";
import { fileOf } from "./live.ts";

const DECK = "# Slide 1: Q3 plan\n\nWhere we are\f# Slide 2: Numbers\n\n- **Sales** up\n  - in the north\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nNotes: say this\nand this\f# Slide 3";

test("a deck's words are slides, with their notes", () => {
  const d = slidesOf(DECK)!;
  assert.deepEqual(d.slides.map((s) => s.t), ["Q3 plan", "Numbers", "Slide 3"]);
  assert.deepEqual(d.slides[1]!.b, ["Sales up", "in the north", "A  ·  B", "1  ·  2"]);
  assert.equal(d.slides[1]!.note, "say this and this");
  assert.match(d.lead, /^3 slides\. The words are shown, not the design\./);
});

test("a PDF's words are pages; a scan with none is not drawn as empty pages", () => {
  const p = pagesOf("One line\nand the rest\n\nNext\fPage two\f")!;
  assert.deepEqual(p.pages.map((g) => g.map((b) => b.text)), [["One line and the rest", "Next"], ["Page two"]]);
  assert.match(p.lead, /^2 pages\./);
  assert.equal(pagesOf(" \f\f"), null);
});

test("Files draws an added deck and PDF from their words, and still names what has none", () => {
  const vd = (name: string, kind: string, text?: string) => ({ file: { fileId: "f1", folderId: "d1", name, kind, size: 10, updatedAt: 0, updatedBy: "you" }, ...(text === undefined ? {} : { text }) });
  assert.equal(fileOf(vd("a.pptx", "presentation", DECK)).slides?.length, 3);
  assert.equal(fileOf(vd("a.pdf", "pdf", "Hello")).docx?.length, 1);
  assert.equal(fileOf(vd("a.pdf", "pdf")).kind, "other");
  assert.equal(fileOf(vd("a.pptx", "presentation", "")).kind, "other");
});

test("slides are found by their headings when the pages were run together", () => {
  const deck = slidesOf("# Slide 1: Plan\n\nWhat we ship\n\n# Slide 2\n\n- First\n\n# Slide 3: Who\n\nNotes: say it slowly");
  assert.deepEqual(deck?.slides.map((s) => s.t), ["Plan", "Slide 2", "Who"]);
});

test("a PDF says how many pages it has, also when only one page of words came", () => {
  assert.match(pagesOf("All of it.", 2)!.lead, /^2 pages\./);
});
