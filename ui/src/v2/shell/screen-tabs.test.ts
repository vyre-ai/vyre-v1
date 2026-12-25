// The open screen tab says so to the browser: a screen reader hears which one is open, and the button check knows a press on it rightly changes nothing (release run 25 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { wallHtml } from "./view.ts";

test("the open screen tab is marked as the current one, and only that one", () => {
  const html = wallHtml({ screens: [{ name: "Work", items: [] }, { name: "Later", items: [] }], screen: 0, projects: [], checklist: null } as never);
  const tabs = [...html.matchAll(/<button[^>]*data-act="screen"[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(tabs.map((b) => b.includes("aria-current=\"true\"")), [true, false]);
});
