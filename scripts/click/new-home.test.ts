// The click check on the new home (/v2), in a real browser on a small page built like it. No exported app is needed.
// 25 Dec 2026: the new home (/v2) has no older frame around it. The checker waited 40 s for that frame, never pressed Escape, and called the three buttons behind the open search window dead.
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "./page-side.mjs";
import { rescue, rescued } from "./dead-buttons.mjs";

const pw = await import("playwright-core").catch(() => null);
const browser = await pw?.chromium.launch({ args: ["--no-sandbox"] }).catch(() => null);
test.after(() => browser?.close());
const noBrowser = browser ? false : "no Chromium on this machine";
async function newHome(o: { escapeCloses: boolean; clicks: number }) {
  const page = await browser!.newPage({ viewport: { width: 800, height: 600 } });
  await page.setContent(`<body style="margin:0"><div data-testid="v2-surface" style="position:absolute;inset:0"><div style="position:absolute;inset:0">
    <header><button data-dbg-i="0" aria-label="Account">Account</button></header>
    <div id="pal"><div style="position:fixed;inset:0"></div><div role="dialog" aria-label="Search" style="position:fixed;top:200px;left:200px">Search</div></div>
  </div></div></body>`);
  if (o.escapeCloses)
    await page.evaluate(() =>
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") document.getElementById("pal")?.remove();
      }),
    );
  const pt = await page.evaluate(P.pointFor, [0, P.FRAME] as never);
  const waits = rescued.waits.length;
  const r = await rescue({ page, clicksSinceLoad: o.clicks } as never, { i: 0, label: "Account" }, pt);
  await page.close();
  return { before: pt as { x: number | null }, pt: r.pt as { x: number | null; stuck?: string }, waited: rescued.waits.length - waits };
}
test("new home: on the new home, a button behind the search window the checker opened is pressed after Escape, with no wait for the older frame", { skip: noBrowser }, async () => {
  const r = await newHome({ escapeCloses: true, clicks: 1 });
  assert.equal(r.before.x, null, "the search window covers it first");
  assert.ok(r.pt.x !== null, "it can be pressed after Escape");
  assert.equal(r.waited, 0);
});
test("new home: on the new home, a search window that Escape does not close, or that nobody opened, is still a failure", { skip: noBrowser }, async () => {
  assert.match((await newHome({ escapeCloses: false, clicks: 1 })).pt.stuck ?? "", /stays after Escape/);
  assert.match((await newHome({ escapeCloses: true, clicks: 0 })).pt.stuck ?? "", /nothing was opened/);
});
test("new home: the new home counts as on screen only once it has drawn something, or said why it could not", { skip: noBrowser }, async () => {
  const page = await browser!.newPage();
  const seen = async (inner: string) => {
    await page.setContent(`<div data-testid="v2-surface">${inner}</div>`);
    return page.locator(P.FRAME).count();
  };
  assert.equal(await seen("<div></div>"), 0);
  assert.equal(await seen("<div><main>Home</main></div>"), 1);
  assert.equal(await seen('<div></div><p role="alert">Could not open Home</p>'), 1);
  await page.close();
});
