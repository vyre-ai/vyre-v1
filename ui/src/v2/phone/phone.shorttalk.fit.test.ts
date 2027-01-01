// A short talk rests down by the message box, and a long one still scrolls from its first message.
// @reads /ui/src/v2/phone/phone.css
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "phone.css"), "utf8");

test("a short talk stands by the box; a long one keeps its first message in reach", async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await p.setContent(`<!doctype html><html><head><style>${css} body{margin:0}</style></head><body><div class="v2-phone" style="position:relative;width:390px;height:844px"><div class="sc" style="position:absolute;inset:0"><div class="at pg thr"><div class="chat"><div class="ms">Hello</div></div></div></div></div></body></html>`);
    const look = () => p.evaluate(() => {
      const at = document.querySelector(".at")!, all = document.querySelectorAll(".ms");
      const a = at.getBoundingClientRect(), first = all[0]!.getBoundingClientRect(), last = all[all.length - 1]!.getBoundingClientRect();
      return { below: a.bottom - last.bottom, first: first.top - a.top, scrolls: at.scrollHeight > at.clientHeight + 1 };
    });
    const short = await look();
    assert.ok(short.below < 210, `the talk ends just above the box, not ${short.below} away`);
    assert.equal(short.scrolls, false);
    await p.evaluate(() => { document.querySelector(".chat")!.innerHTML = Array.from({ length: 60 }, (_, n) => `<div class="ms">Line ${n}</div>`).join(""); });
    const long = await look();
    assert.equal(long.scrolls, true);
    assert.ok(long.first >= 0, "the first message is not pushed out above the top");
  } finally {
    await browser.close();
  }
});
