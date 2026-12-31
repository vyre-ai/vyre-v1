// The closing rule (layers.ts) on the screens that have menus, pickers and cards: Esc and a press elsewhere close each one.
// @reads ./harness/harness.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type OpenOptions, type Opened } from "./harness/browser.ts";

test.after(closeBrowser);

interface Panel { name: string; mod: string; options?: OpenOptions; before?: string[]; opener: string; panel: string }

const at: OpenOptions = { now: "2026-12-22T03:00:00Z" };
const PANELS: Panel[] = [
  { name: "the lead card", mod: "app", options: { ...at, view: "app" }, opener: '[data-act="card"]', panel: ".cd" },
  { name: "the lead filter", mod: "app", options: { ...at, view: "app" }, before: ['[data-act="tab"][data-k="leads"]'], opener: '[data-act="fmenu"]', panel: ".ap-pop" },
  { name: "an app's card", mod: "app", options: { ...at, view: "gallery" }, opener: '[data-act="gopen"]', panel: ".cd" },
  { name: "a flow step", mod: "app", options: { ...at, view: "app", size: { width: 420, height: 900 } }, before: ['[data-act="tab"][data-k="flow"]'], opener: ".fn[data-n]", panel: ".fw-p" },
  { name: "a dashboard menu", mod: "dashboard", options: at, opener: ".db-wh", panel: ".db-menu" },
  { name: "a run's word menu", mod: "run", options: { ...at, view: "loop", id: "fu" }, opener: ".rn-w", panel: ".rn-menu" },
  { name: "a data menu", mod: "data", options: { ...at, view: "table", id: "leads" }, opener: '.dt-wd[data-a="m"]', panel: ".dt-menu" },
  { name: "a column menu", mod: "data", options: { ...at, view: "table", id: "leads" }, opener: ".tb-hm", panel: ".tb-menu" },
  { name: "a settings menu", mod: "settings", options: { ...at, view: "settings" }, opener: '.vs-w[data-a="menu"]', panel: ".vg-pop" },
  { name: "whose view", mod: "view", options: { ...at, view: "page", id: "ads" }, opener: ".who-b", panel: ".who-m" },
  { name: "the thread menu", mod: "chrome", options: at, opener: '[data-a="threads"]', panel: ".vcx-thm" },
  { name: "the work plus menu", mod: "work", options: at, opener: '[data-a="wplus"]', panel: ".w-menu" },
  { name: "the huddle's bring menu", mod: "huddle", options: at, opener: '[data-ha="bringtoggle"]', panel: ".hd-menu" },
];

const shown = (s: Opened, sel: string): Promise<number> => s.page.evaluate<number>(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length).length`);
const settle = (s: Opened): Promise<unknown> => s.page.evaluate("new Promise((done) => setTimeout(done, 50))");

for (const p of PANELS) {
  test(`${p.name} closes by Esc and by a press elsewhere`, async () => {
    const s = await openSurface(p.mod, p.options);
    for (const b of p.before ?? []) { await s.waitFor(b); await s.click(b); }
    const open = async (): Promise<void> => {
      await s.waitFor(p.opener);
      await s.click(`${p.opener} >> nth=0`);
      await s.waitFor(p.panel);
    };
    const gone = async (how: string): Promise<void> => {
      await settle(s);
      assert.equal(await shown(s, p.panel), 0, `still open after ${how}`);
    };
    await open();
    await s.page.press("body", "Escape");
    await gone("Esc");
    await open();
    await s.page.evaluate("(() => { const b = document.createElement('button'); b.textContent = 'elsewhere'; document.body.append(b); b.click(); b.remove(); })()");
    await gone("a press elsewhere");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}

test("a press on the words inside the lead card leaves it open", async () => {
  const s = await openSurface("app", { ...at, view: "app" });
  await s.waitFor('[data-act="card"]');
  await s.click('[data-act="card"] >> nth=0');
  await s.waitFor(".cd-h");
  await s.click(".cd-h >> nth=0");
  await settle(s);
  assert.equal(await shown(s, ".cd"), 1);
  await s.close();
});
