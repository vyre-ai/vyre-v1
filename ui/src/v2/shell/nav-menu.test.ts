// The nav menu: pressing the Space name opens a list of all sections.
import assert from "node:assert/strict";
import test from "node:test";
import { topHtml } from "./view.ts";
import { navHtml } from "./panels.ts";
import type { TopState } from "./view.ts";

const top = (o: Partial<TopState> = {}): string =>
  topHtml({ space: { name: "Northwind", me: { id: "u", name: "Jordan Lee", email: "j@ex.com" } }, counts: { running: 0, needs: 0, messages: 0 }, awayOn: null, tray: false, canBack: false, canFwd: false, backTip: "Back", fwdTip: "Forward", quietNeed: false, minimized: 0, ovOpen: false, ...o });

test("the space button opens a nav menu, not the wall", () => {
  assert.match(top(), /data-act="nav"/);
  assert.doesNotMatch(top(), /data-act="wall"/);
  assert.match(top(), /aria-haspopup="menu"/);
});

test("navHtml renders all ten sections", () => {
  const html = navHtml(0, 48, () => () => {});
  for (const label of ["Chats", "Files", "Mail", "Calendar", "Tasks", "Data", "Automations", "Vault", "Team", "Settings"]) {
    assert.match(html, new RegExp(label), label);
  }
  assert.match(html, /data-act="open-tool"/);
  assert.match(html, /role="menu"/);
  assert.match(html, /x7-navm/);
});

test("a section that only the app as it was can show is left out when it does not open here", () => {
  const html = navHtml(0, 48, () => null);
  for (const gone of ["Calendar", "Tasks"]) assert.doesNotMatch(html, new RegExp(`>${gone}<`), gone);
  for (const kept of ["Chats", "Files"]) assert.match(html, new RegExp(`>${kept}<`), kept);
});
