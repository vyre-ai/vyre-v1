// A warning or note box inside an answer reads like text: its title on one line, the words under it across the box, room under the last line. On a computer and a phone.
// @reads /ui/src/v2/md.ts
// @reads /ui/src/v2/md.css
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { mdHtml } from "../md.ts";

test.after(closeBrowser);

const KINDS = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"];
const WORDS = "Check the total before you send it, because the price list changed this week and last month's sheet is still the one attached to the draft.";
const boxes = KINDS.map((k) => `> [!${k}]\n> ${WORDS}`).join("\n\n");

for (const [where, size] of [["computer", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`every call-out box is laid out as text on a ${where}`, async () => {
    const s = await openSurface("room", { id: "web", size });
    await s.waitFor(".msg .md");
    const found = await s.page.evaluate((html: string) => {
      const md = document.querySelector<HTMLElement>(".v2-room .msg .md")!;
      md.innerHTML = html;
      return [...md.querySelectorAll<HTMLElement>("blockquote")].map((b) => {
        const title = b.querySelector("strong")!.getBoundingClientRect(), box = b.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(b.lastChild!);
        const text = words.getBoundingClientRect();
        return { title: title.height, under: text.top - title.bottom, wide: text.width / box.width, foot: box.bottom - text.bottom };
      });
    }, mdHtml(boxes));
    assert.equal(found.length, KINDS.length);
    for (const [i, f] of found.entries()) {
      assert.ok(f.title < 32, `${KINDS[i]}: the title breaks into lines, ${f.title}px tall`);
      assert.ok(f.under > -4, `${KINDS[i]}: the words stand beside the title, not under it`);
      assert.ok(f.wide > 0.6, `${KINDS[i]}: the words take only ${Math.round(f.wide * 100)}% of the box`);
      assert.ok(f.foot >= 4, `${KINDS[i]}: the last line has ${f.foot}px under it`);
    }
    await (s.page as unknown as { screenshot(o: object): Promise<unknown> }).screenshot({ path: `${process.env.SHOTS ?? "/tmp"}/callout-${where}.png` });
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}
