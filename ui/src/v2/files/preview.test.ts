// The small picture of a file: outside text stays text, and nothing is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { folderArt, preview } from "./preview.ts";
import type { Node } from "./queries.ts";
import { caption } from "./view.ts";

const file = (name: string, more: Partial<Node> = {}): Node => ({ kind: "file", id: "f1", name, ...more });
const BAD = '<img src=x onerror="a()">';

test("markup in a name or a text shows as text", () => {
  for (const html of [preview(file(BAD), undefined), preview(file(BAD, { type: "presentation" }), undefined), preview(file("a"), { text: `# ${BAD}\n${BAD}` })]) {
    assert.ok(!html.includes("<img"), html);
    assert.ok(html.includes("&lt;img"), html);
  }
});

test("an unsafe address is never used as a picture source", () => {
  for (const url of ["javascript:alert(1)", "data:image/png;base64,AAAA", "file:///etc/passwd", "//evil.example/a.png", 'https://a.example/" onerror="x']) {
    const html = preview(file("a.png"), { url });
    assert.ok(!html.includes("<img"), url);
    assert.ok(html.includes("<b>a.png</b>"), url);
  }
});

test("a safe address covers the box", () => {
  const html = preview(file("a.png"), { url: "https://files.example/t.png?a=1&b=2" });
  assert.ok(html.includes('<img alt="" loading="lazy" src="https://files.example/t.png?a=1&amp;b=2">'), html);
});

test("a plain text file shows its first line as the title, then at most six lines", () => {
  const html = preview(file("a.txt"), { text: `\n## Our prices\n\n1\n2\n3\n4\n5\n${"x".repeat(300)}\nseventh` });
  assert.ok(html.includes("<b>Our prices</b>"), html);
  assert.equal(html.match(/<p>/g)?.length, 6);
  assert.ok(html.includes(`<p>${"x".repeat(200)}</p>`));
  assert.ok(!html.includes("seventh"));
});

test("a Markdown file is drawn, with no raw signs and nothing to press inside it", () => {
  const html = preview(file("a.md"), { text: "# Our **prices**\n\n| Plan | Price |\n|---|---|\n| Solo | 9 |\n\n- [x] [done](https://acme.test)" });
  assert.ok(html.includes("<strong>prices</strong>") && html.includes("<table>") && html.includes('role="checkbox"'), html);
  assert.ok(!html.includes("**") && !html.includes("|---") && !html.includes("<a "), html);
});

test("without text or a picture the shape follows the kind", () => {
  assert.ok(preview(file("Leads", { kind: "list" }), undefined).includes('class="sh"'));
  assert.ok(preview(file("Plans", { type: "spreadsheet" }), undefined).includes('class="sh"'));
  assert.ok(preview(file("Pitch", { type: "presentation" }), undefined).includes('<div class="sl"><b>Pitch</b></div>'));
  assert.ok(preview(file("a.pdf", { type: "pdf" }), { text: "  \n" }).includes('<i style="width:'));
});

test("a folder never puts a bad colour into its style and shows at most two pictures", () => {
  for (const colour of ["red;background:url(x)", '#fff" onclick="x', "#12345", ""]) {
    assert.ok(folderArt(colour, []).startsWith('<span class="fd" style="--fc:#9A9A9A">'), colour);
  }
  assert.ok(folderArt("#A8684A", []).includes("--fc:#A8684A"));
  assert.ok(folderArt("#abc", []).includes("--fc:#abc"));
  const html = folderArt("#abc", ["ONE", "TWO", "THREE"]);
  assert.ok(html.includes('<span class="pk k2">TWO</span><span class="pk k1">ONE</span><i class="fr"></i>'), html);
  assert.ok(!html.includes("THREE"));
});

test("a connected folder that has not been read does not say it is empty", () => {
  assert.equal(caption({ kind: "folder", id: "f", name: "Clients", from: "Google Drive", count: 0 }, 0), "");
  assert.equal(caption({ kind: "folder", id: "f", name: "Clients", count: 0 }, 0), "Empty");
});

test("an empty file is a blank page with its name", () => {
  const html = preview(file("notes.md", { type: "markdown" }), { text: "" });
  assert.ok(html.includes("<b>notes.md</b>"), html);
  assert.ok(!html.includes("<i "), html);
});
