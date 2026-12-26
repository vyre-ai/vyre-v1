// A slow connection, for every screen that stays open and is only told a new address: what was asked for first and arrives last is not drawn over what is open now.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";

after(closeBrowser);

interface Case {
  surface: string;
  view: string;
  /** opened first and slow, then the one opened after it */
  slow: string;
  open: string;
  /** Marks an answer with what it was asked for, where the sample gives every address the same one. */
  mark?: string;
}

const CASES: Case[] = [
  { surface: "view", view: "file", slow: "pricing", open: "copy" },
  { surface: "view", view: "page", slow: "ads", open: "calls" },
  { surface: "make", view: "made", slow: "one", open: "two", mark: "(q, i, v) => q === 'make.made' ? { ...v, lead: 'Made of ' + i.id } : v" },
  { surface: "ledger", view: "task", slow: "v2", open: "t4" },
  { surface: "app", view: "site", slow: "website", open: "outreach" },
  { surface: "chrome", view: "side", slow: "one", open: "two", mark: "(q, i, v) => q === 'chrome.side' ? { ...v, project: { id: i.project, name: 'Project ' + i.project } } : v" },
];

for (const c of CASES)
  test(`${c.surface}, ${c.view}: the one opened last stays`, async () => {
    const s = await openSurface(c.surface, { view: c.view, id: c.open });
    const settle = (): Promise<unknown> => s.page.evaluate("new Promise((r) => setTimeout(() => requestAnimationFrame(() => r(0)), 120))");
    const go = (id: string): Promise<unknown> => s.page.evaluate(`window.__v2.surface.update(${JSON.stringify({ id })})`);
    await settle();
    await s.page.evaluate(`(() => {
      const p = window.__v2.provider, get = p.get.bind(p), mark = ${c.mark ?? "(q, i, v) => v"};
      window.__held = [];
      p.get = async (q, i) => {
        if (window.__slow && JSON.stringify(i ?? null).includes('"' + window.__slow + '"')) await new Promise((r) => window.__held.push(r));
        return mark(q, i, await get(q, i));
      };
      window.__slow = ${JSON.stringify(c.slow)};
      window.__free = async () => { window.__slow = ""; while (window.__held.length) { window.__held.splice(0).forEach((f) => f()); await new Promise((r) => setTimeout(r, 30)); } };
    })()`);
    await go(c.slow);
    await s.page.waitForFunction("window.__held.length > 0" as never);
    await go(c.open);
    await settle();
    const before = await s.text();
    await s.page.evaluate("window.__free()");
    await settle();
    assert.equal(await s.text(), before);
    // the check itself: the slow one does look different when it is the one asked for
    await go(c.slow);
    await settle();
    assert.notEqual(await s.text(), before);
    await s.page.close();
  });
