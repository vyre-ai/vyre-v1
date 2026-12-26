// The nav menu on the phone: pressing the Space name opens a list of all sections.
import assert from "node:assert/strict";
import test from "node:test";
import { viewHome } from "./home.ts";
import type { Home } from "./types.ts";

const home: Home = { space: "Northwind", needs: 0, messages: 0, cards: [], placeholder: "Ask anything" };

test("space button has aria-haspopup and aria-expanded=false by default", () => {
  const html = viewHome(home, "", "<span>J</span>", false, false);
  assert.match(html, /data-a="space"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
});

test("navOpen=true renders every section that has a 2.0 page", () => {
  const html = viewHome(home, "", "<span>J</span>", false, true);
  for (const label of ["Chats", "Forum", "Files", "Mail", "Tasks", "Data", "Automations", "Vault", "Team", "Settings"]) {
    assert.match(html, new RegExp(label), label);
  }
  assert.match(html, /data-a="nav-go"/);
  assert.match(html, /aria-expanded="true"/);
});

test("no line for a screen 2.0 does not have yet: Calendar would press into nothing", () => {
  assert.doesNotMatch(viewHome(home, "", "<span>J</span>", false, true), /data-to="calendar"/);
});

test("the list under your picture ends with Report a problem", () => {
  const html = viewHome(home, "", "<span>J</span>", true);
  assert.match(html, /data-a="me-go" data-to="report">Report a problem</);
});
