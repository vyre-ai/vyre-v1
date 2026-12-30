// A file the page can not show says what it is, with no number or word that did not come from the file.
import test from "node:test";
import assert from "node:assert/strict";
import { fileOf } from "./live.ts";
import { otherHtml, wholeFile } from "./file-other.ts";
import { PART_BYTES } from "../../../../lib/file-limits.ts";
import { toBase64 } from "../base64.ts";

const row = (name: string, kind: string, mime?: string) => ({ file: { fileId: "f1", folderId: "d1", name, kind, size: 714, updatedAt: 1, updatedBy: "u", ...(mime ? { mime } : {}) } });

test("a Google Doc is called a Google Doc, with no size and no made-up contents", () => {
  const html = otherHtml(fileOf(row("!!Intake AI", "google_native", "application/vnd.google-apps.document")));
  assert.ok(html.includes("This is a Google Doc. Vyre can not show it here yet."), html);
  assert.ok(html.includes(">Download<"), html);
  assert.ok(!/archive|214|714/.test(html), html);
});

test("a zip says it is a zip and how big it really is", () => {
  const html = otherHtml(fileOf(row("old.zip", "archive")));
  assert.ok(html.includes("This is a zip file, 714 B."), html);
});

test("a kind with nothing to draw from is not drawn as if it were", () => {
  for (const [name, kind] of [["a.pdf", "pdf"], ["a.pptx", "presentation"], ["a.xlsx", "spreadsheet"], ["a.mp4", "video"], ["a.mp3", "audio"], ["a.png", "image"], ["a.md", "markdown"]] as const)
    assert.equal(fileOf(row(name, kind)).kind, "other", name);
});

test("what can be shown still is", () => {
  assert.equal(fileOf({ ...row("a.md", "markdown"), text: "" }).kind, "doc");
  assert.equal(fileOf({ ...row("a.ts", "code"), text: "x" }).kind, "code");
  assert.equal(fileOf({ ...row("a.png", "image"), previewUrl: "/spaces/s/files/f1" }).kind, "image");
  assert.equal(fileOf({ ...row("a.html", "other"), text: "<p>x</p>" }).kind, "html");
});

test("an address that is not a web address is not made into a link", () => {
  const f = fileOf(row("d", "google_native"));
  const html = otherHtml({ ...f, other: { ...f.other!, link: { url: "javascript:alert(1)", app: "Google Docs" } } });
  assert.ok(!html.includes("<a "), html);
});

test("a big file comes down a piece at a time, whole", async () => {
  const whole = new Uint8Array(PART_BYTES * 2 + 7).fill(5);
  const asked: number[] = [];
  const data = {
    get: async (_q: string, i: { offset: number; length: number }) => {
      asked.push(i.offset);
      return { base64: toBase64(whole.subarray(i.offset, i.offset + i.length)), size: whole.length, mime: "video/mp4" };
    },
  };
  const got = await wholeFile({ data } as never, "f1");
  assert.equal(got!.parts.reduce((n, p) => n + p.length, 0), whole.length);
  assert.deepEqual(asked, [0, PART_BYTES, PART_BYTES * 2]);
});
