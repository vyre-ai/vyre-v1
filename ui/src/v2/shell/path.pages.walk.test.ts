// What Team, Settings and Mail tell their window's path, in a real browser on the sample.
// @reads /ui/src/v2/mail/index.ts /ui/src/v2/mail/model.ts /ui/src/v2/team/index.ts /ui/src/v2/settings/settings.ts /ui/src/v2/settings/sys.ts
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Opened } from "../harness/browser.ts";
import { headHtml } from "./windows.ts";
import type { Pane, Stage } from "./stage.ts";

after(closeBrowser);
const at = { now: "2026-12-17T09:00:00Z" };
const said = async (s: Opened): Promise<string[] | undefined> =>
  (await s.events()).filter((e) => e.action?.type === "crumbs").map((e) => (e.action!["steps"] as Array<{ name: string }>).map((x) => x.name)).at(-1);
const back = (s: Opened) => s.page.evaluate("window.__v2.surface.way('')");

test("Team says whose page is open, and pressing Team goes back to everyone", async () => {
  const s = await openSurface("team", { view: "", ...at });
  await s.waitFor(".gr .ag");
  await s.click('.ag[data-id="mira"]');
  await s.waitFor(".thr");
  assert.deepEqual(await said(s), ["Mira"]);
  await back(s);
  await s.waitFor(".gr .ag");
  assert.deepEqual(await said(s), []);
  await s.close();
});

test("a window called after the agent on its page starts its path with the place", () => {
  const pane = { key: "k", kind: "team", surface: "team", title: "Mira", icon: "people", col: "list", conv: false, target: { kind: "team" }, crumbs: [{ id: "mira", name: "Mira" }] } as unknown as Pane;
  const head = headHtml(pane, { i: 0, stage: { panes: [pane], shelf: [], focus: 0 } as unknown as Stage });
  assert.deepEqual([...head.matchAll(/<bdi>([^<]*)<\/bdi>/g)].map((m) => m[1]), ["Team", "Mira"]);
});

test("Settings says which page is open, and pressing Settings closes it", async () => {
  const s = await openSurface("settings", { view: "settings", ...at });
  await s.waitFor('[data-a="part"][data-part="ai"]');
  await s.click('[data-a="part"][data-part="ai"]');
  await s.waitFor(".vs-panel");
  assert.deepEqual(await said(s), ["AI accounts"]);
  await back(s);
  await s.page.waitForFunction("!document.querySelector('.vs-panel')");
  assert.deepEqual(await said(s), []);
  await s.close();
});

test("Mail says which letter is open, one that needs you too", async () => {
  const s = await openSurface("mail", { view: "mail", ...at });
  await s.waitFor(".nr .rh");
  await s.click(`.nr .rh:has-text("Contract for 40 seats")`);
  await s.page.waitForSelector(".nr.open");
  assert.deepEqual(await said(s), ["Contract for 40 seats"]);
  await back(s);
  await s.page.waitForFunction("!document.querySelector(\".nr.open\")");
  assert.deepEqual(await said(s), []);
  await s.close();
});
