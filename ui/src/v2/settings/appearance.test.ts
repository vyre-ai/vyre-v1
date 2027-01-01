// Appearance in Settings: light or dark, text size, row spacing and movement.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { shortcutList } from "./shortcuts.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

async function page(got: unknown = { row: { value: { mode: "dark", text: 110 } } }) {
  const el = fakeEl();
  const k = fakeCtx(got ? { "settings.look": got } : {}, { view: "settings", start: ["still", "page=appearance"] });
  const told: unknown[] = [];
  (k.ctx as { onAction: unknown }).onAction = (a: unknown) => told.push(a);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, told };
}

test("shows the person’s own choices, and a plain default for what they never chose", async () => {
  const { el } = await page();
  const t = words(el);
  for (const s of ["Colours:", "Like this computer", "Text size: 110%", "Rows:", "Movement:"]) assert.ok(t.includes(s), `${s} :: ${t}`);
});

test("each press tells the app what was chosen and shows it at once", async () => {
  const { el, told } = await page();
  press(el, "Light");
  press(el, "Larger");
  press(el, "Compact");
  press(el, "Less");
  assert.deepEqual(told.filter((m) => (m as { type?: string }).type !== "crumbs"), [{ type: "look-mode", mode: "light" }, { type: "look", change: { text: 115 } }, { type: "look", change: { density: "compact" } }, { type: "look", change: { rm: true } }]);
  assert.ok(words(el).includes("Text size: 115%"), words(el));
});

test("the text size stops at the largest, with no button past it", async () => {
  const { el } = await page({ row: { value: { text: 130 } } });
  const t = words(el);
  assert.ok(t.includes("Smaller") && !t.includes("Larger"), t);
});

test("when the read fails it says so and offers another try", async () => {
  const { el } = await page(null);
  const t = words(el);
  assert.ok(t.includes("Your choices could not be loaded.") && t.includes("Try again"), t);
});

test("on a real server the page reads the person\u2019s own look", async () => {
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still", "page=appearance"] });
  const calls: unknown[] = [];
  const client = { call: async (cap: string, input: unknown) => (cap === "settings.get" ? (calls.push(input), { row: { value: { mode: "dark", text: 115 } } }) : {}) };
  (k.ctx as { data: unknown }).data = createLiveProvider(client, maps);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(words(el).includes("Text size: 115%"), words(el));
  assert.ok(calls.some((c) => (c as { key?: string }).key === "appearance.look"), JSON.stringify(calls));
});

test("the keys that work are listed, with this computer\x27s own Command key", async () => {
  const { el } = await page();
  const t = words(el);
  for (const s of ["Keyboard shortcuts:", "Search and do anything", "Find in this chat"]) assert.ok(t.includes(s), `${s} :: ${t}`);
  assert.ok(shortcutList("MacIntel").includes("\u2318 K") && shortcutList("Win32").includes("Ctrl K"));
});
