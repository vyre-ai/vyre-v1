import { test } from "node:test";
import assert from "node:assert/strict";
import { cosHtml, cosNoteOf, markChosen, markKey, whyKey } from "./cos-note.ts";

const block = { type: "cos_note", data: { ideaId: "ida_1", why: "It is in your <calendar>.", url: "https://example.org/a" } };

test("only the Chief of Staff block is a note, and only a web address is a link", () => {
  assert.equal(cosNoteOf({ type: "text", data: {} }), null);
  assert.equal(cosNoteOf({ ...block, data: { ...block.data, url: "javascript:alert(1)" } })?.url, undefined);
});

test("why opens under the line, as words, and one mark is pressed at a time", () => {
  const n = cosNoteOf(block)!;
  assert.ok(!cosHtml(n, {}).includes("calendar"));
  const open: Record<string, boolean> = { [whyKey(n)]: true };
  markChosen(open, n.ideaId, "useful");
  markChosen(open, n.ideaId, "wrong");
  assert.equal(open[markKey(n.ideaId, "useful")], false);
  const html = cosHtml(n, open);
  assert.ok(html.includes("It is in your &lt;calendar&gt;."), html);
  assert.equal(html.split('aria-pressed="true"').length - 1, 1);
});
