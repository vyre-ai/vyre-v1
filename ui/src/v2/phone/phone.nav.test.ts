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

test("navOpen=true renders all ten sections", () => {
  const html = viewHome(home, "", "<span>J</span>", false, true);
  for (const label of ["Chats", "Files", "Mail", "Calendar", "Tasks", "Data", "Automations", "Vault", "Team", "Settings"]) {
    assert.match(html, new RegExp(label), label);
  }
  assert.match(html, /data-a="nav-go"/);
  assert.match(html, /aria-expanded="true"/);
});
