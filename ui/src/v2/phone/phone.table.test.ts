// A wide table in a phone chat scrolls sideways and a row is no taller than its words need.
// @reads /ui/src/v2/phone/phone.css
// @reads /ui/src/v2/md.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { mdHtml } from "../md.ts";

test.after(closeBrowser);

const TABLE = `| Container | Image | Status | Ports | What it is for |
|---|---|---|---|---|
| vyre-server | vyre/server:2.0.0-rc.40 | Up 2 hours | 127.0.0.1:8787 | The server itself, which answers your app and keeps your data |
| space-browser | vyre/space-browser:rc.40 | Up 2 hours | none | Opens pages |`;

test("five columns on a phone keep short rows and scroll sideways", async () => {
  const s = await openSurface("phone", { view: "thread", id: "calls:v3", size: { width: 390, height: 844 }, touch: true });
  await s.waitFor(".ms-t.md");
  const got = await s.page.evaluate((html: string) => {
    const md = Array.from(document.querySelectorAll(".ms-t.md") as unknown as ArrayLike<HTMLElement>).pop()!;
    md.innerHTML = html;
    md.scrollIntoView();
    const box = md.querySelector(".tw") as HTMLElement;
    return { scrolls: box.scrollWidth > box.clientWidth, rows: Array.from(md.querySelectorAll("tbody tr") as unknown as ArrayLike<HTMLElement>).map((r) => r.getBoundingClientRect().height) };
  }, mdHtml(TABLE));
  assert.ok(got.scrolls, "the table scrolls sideways");
  assert.ok(got.rows[0]! < 80, `a long last column is at most two or three lines: ${got.rows[0]}`);
  assert.ok(got.rows[1]! < 45, `a short row is one line: ${got.rows[1]}`);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
