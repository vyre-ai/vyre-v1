// A link into Settings (an address, a line in 2.0) shows that page in the Settings tab already open: visits never pile up tabs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_TABS, openTab, placeTab } from "./store.ts";

const link = (s: typeof EMPTY_TABS, page: string) => openTab(s, placeTab("settings", `page=${page}`), false, false, true);

test("a second and third link into Settings keep one Settings tab", () => {
  let s = openTab(EMPTY_TABS, placeTab("chats"));
  s = link(s, "data");
  s = openTab(s, placeTab("chats"));
  s = link(s, "signin");
  s = link(s, "apps");
  const settings = s.tabs.filter((t) => t.place === "settings");
  assert.equal(settings.length, 1, JSON.stringify(settings));
  assert.equal(settings[0]?.hash, "page=apps");
  assert.equal(s.active, settings[0]?.key);
});

test("a page asked for beside (Cmd-press) still gets its own tab", () => {
  let s = link(openTab(EMPTY_TABS, placeTab("chats")), "data");
  s = openTab(s, placeTab("settings", "page=signin"));
  assert.equal(s.tabs.filter((t) => t.place === "settings").length, 2);
});
