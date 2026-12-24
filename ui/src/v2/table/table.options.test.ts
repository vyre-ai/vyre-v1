// The shared table's data options, each in a real browser on the demo surface: check boxes and a bulk bar, header menus and worked-out columns, totals, a new row line,
// the question before a fill, a press held on a cell, a face in a cell, and pages with Show more.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";
import { aggregateOf, cellValue, sortRows } from "./columns.ts";
import { rows } from "./sample.ts";
import type { TableColumn } from "./types.ts";

after(closeBrowser);
const open = (start: string[], o: Parameters<typeof openSurface>[1] = {}): Promise<Harness> => openSurface(import.meta.dirname, { ...o, start });
const count = (h: Harness, sel: string): Promise<number> => h.page.locator(sel).count();
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const cellSel = (r: number, c: number): string => `.v2 .tb-c[data-r="${r}"][data-c="${c}"]`;
const ready = async (h: Harness): Promise<void> => {
  await h.page.waitForSelector(".v2 .tb-tr, .v2 .tb-gh");
};
const actions = async (h: Harness, type: string): Promise<Array<Record<string, unknown>>> => (await h.log()).filter((e) => e.kind === "action" && e.v["type"] === type).map((e) => e.v);

test("the pure parts: a worked-out column orders and totals by its own function", () => {
  const col: TableColumn = { key: "x", title: "X", kind: "number", aggregate: "sum", value: (r) => (typeof r["seats"] === "number" ? r["seats"] * 2 : null) };
  const rs = rows(4);
  assert.equal(cellValue(col, rs[1]!), 28);
  assert.equal(aggregateOf(col, rs), String(rs.reduce((n, r) => n + Number(r["seats"]) * 2, 0)));
  assert.equal(aggregateOf({ key: "k", title: "K", aggregate: "count" }, rs), "4");
  assert.equal(aggregateOf({ key: "k", title: "K", aggregate: "avg" }, [{ id: "a", k: 1 }, { id: "b", k: 2 }]), "1.5");
  assert.equal(aggregateOf({ key: "k", title: "K" }, rs), "");
  const sorted = sortRows(rs, { key: "x", dir: -1 }, [col]);
  assert.equal(sorted[0]?.["seats"], Math.max(...rs.map((r) => Number(r["seats"]))));
});

test("check boxes: a box on each row and in the header, a bulk bar with the count and its buttons, Clear", async () => {
  const h = await open(["check"]);
  await ready(h);
  await h.page.locator('.v2 .tb-ck[data-id="r0"]').check();
  await h.page.locator('.v2 .tb-ck[data-id="r2"]').check();
  assert.equal(await text(h, ".v2 .tb-bn"), "2 selected");
  assert.deepEqual((await actions(h, "check")).at(-1)?.["ids"], ["r0", "r2"]);
  await h.page.locator('.v2 [data-a="bulk"]').click();
  assert.deepEqual((await actions(h, "bulk")).at(-1), { type: "bulk", action: "ask", ids: ["r0", "r2"] });
  await h.page.locator('.v2 [data-a="bclear"]').click();
  assert.equal(await count(h, ".v2 .tb-bulk"), 0);
  await h.page.locator('.v2 [data-a="checkall"]').check();
  assert.equal(await text(h, ".v2 .tb-bn"), "318 selected");
  assert.equal(await count(h, ".v2 .tb-tr.checked") > 0, true);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("header menus: sort both ways, hide, the caller's items, a note, and Escape closes; a worked-out column sorts too", async () => {
  const h = await open(["hmenu"]);
  await ready(h);
  await h.page.locator('.v2 .tb-hm[data-c="1"]').click();
  assert.deepEqual(await h.page.locator(".v2 .tb-menu .tb-mi").allInnerTexts(), ["Sort first to last", "Sort last to first", "Hide this column", "Show only this plan"]);
  await h.page.locator('.v2 .tb-mi[data-k="sort-desc"]').click();
  assert.equal(await h.page.locator('.v2 .tb-hc:has([data-c="1"].tb-th)').getAttribute("aria-sort"), "descending");
  assert.equal(await count(h, ".v2 .tb-menu"), 0);
  await h.page.locator('.v2 .tb-hm[data-c="1"]').click();
  await h.page.locator('.v2 .tb-mi[data-k="only"]').click();
  assert.deepEqual((await actions(h, "menu")).at(-1), { type: "menu", item: "only", key: "plan" });
  await h.page.locator('.v2 .tb-hm[data-c="2"]').click();
  await h.page.locator('.v2 .tb-mi[data-k="hide"]').click();
  assert.equal(await count(h, '.v2 .tb-th:has-text("Seats")'), 0);
  assert.deepEqual((await actions(h, "hide")).at(-1), { type: "hide", key: "seats" });
  await h.page.locator('.v2 .tb-hm[data-c="2"]').click();
  assert.equal(await text(h, ".v2 .tb-mn"), "Worked out here: seats times 29.");
  await h.page.keyboard.press("Escape");
  assert.equal(await count(h, ".v2 .tb-menu"), 0);
  const first = await h.page.locator('.v2 .tb-tr[data-id] .tb-c[data-c="2"]').first().innerText();
  assert.ok(/^\d+$/.test(first.replace(/,/g, "")), "the Seat price column shows seats times 29");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("totals: a line under each group, and one under the grid when rows are not grouped", async () => {
  const g = await open(["group", "totals", "rows=12"]);
  await ready(g);
  assert.equal(await count(g, ".v2 .tb-gtot"), 3);
  const all = rows(318);
  const few = rows(12);
  const starter = few.filter((r) => r["plan"] === "Starter");
  assert.deepEqual((await text(g, ".v2 .tb-gtot")).split(/\s+/).filter(Boolean), [String(starter.length), starter.reduce((n, r) => n + Number(r["seats"]), 0).toLocaleString("en-US")]);
  await g.close();
  const h = await open(["totals"]);
  await ready(h);
  const line = (await text(h, ".v2 .tb-sum")).replace(/\s+/g, " ").trim();
  assert.ok(line.startsWith("318") && line.includes(all.reduce((n, r) => n + Number(r["seats"]), 0).toLocaleString("en-US")), line);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a new row line: Return sends the text and empties the line", async () => {
  const h = await open(["add"]);
  await ready(h);
  await h.page.locator(".v2 .tb-add-i").fill("Zed Co");
  await h.page.keyboard.press("Enter");
  await h.page.waitForFunction(() => document.querySelector(".v2 .tb-foot")?.textContent?.startsWith("319 of 319"));
  assert.equal(await h.page.locator(".v2 .tb-add-i").inputValue(), "");
  assert.equal((await h.acts()).at(-1)?.a, "table.add");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a fill asks in plain words first: Leave them writes nothing, Set them writes and tells the caller", async () => {
  const h = await open(["confirm"]);
  await ready(h);
  const fill = async (): Promise<void> => {
    await h.page.locator(cellSel(0, 2)).click();
    await h.page.keyboard.press("Shift+ArrowDown");
    await h.page.keyboard.press("Shift+ArrowDown");
    await h.page.keyboard.press("Control+d");
  };
  await fill();
  await h.page.waitForSelector(".v2 .tb-conf");
  assert.equal(await text(h, ".v2 .tb-cq"), "Set 2 cells?");
  await h.page.locator('.v2 [data-a="cno"]').click();
  assert.equal(await count(h, ".v2 .tb-conf"), 0);
  assert.equal((await h.acts()).filter((a) => a.a === "table.edit").length, 0);
  await fill();
  await h.page.locator('.v2 [data-a="cyes"]').click();
  await h.page.waitForFunction(() => document.querySelector(".v2 .tb-conf") === null);
  assert.equal((await h.acts()).filter((a) => a.a === "table.edit").length, 2);
  assert.deepEqual((await actions(h, "confirmed")).at(-1), { type: "confirmed", kind: "fill", cells: 2 });
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a press held on a cell reports after 550 ms of frames; a short press does not", async () => {
  const h = await open(["hold"]);
  await ready(h);
  const box = await h.page.locator(cellSel(1, 0)).boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await h.page.mouse.move(x, y);
  await h.page.mouse.down();
  await h.page.waitForTimeout(150);
  await h.page.mouse.up();
  await h.page.waitForTimeout(700);
  assert.equal((await actions(h, "hold")).length, 0);
  await h.page.mouse.down();
  await h.page.waitForFunction(() => true);
  await h.page.waitForTimeout(800);
  await h.page.mouse.up();
  assert.deepEqual((await actions(h, "hold")).at(-1), { type: "hold", id: "r1", key: "name" });
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a face in a cell: drawn by the shared faces, named for a screen reader", async () => {
  const h = await open(["face"]);
  await ready(h);
  assert.ok((await count(h, '.v2 .tb-fc[role="img"] svg')) > 3);
  assert.equal(await h.page.locator(".v2 .tb-fc").first().getAttribute("aria-label"), "Priya");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("pages: 20 rows, Show more adds 20, and the line goes when none are left", async () => {
  const h = await open(["pages"]);
  await ready(h);
  assert.equal(await count(h, ".v2 .tb-tr[data-id]"), 20);
  assert.equal(await text(h, ".v2 .tb-foot"), "20 of 318");
  assert.equal(await text(h, '.v2 [data-a="more"]'), "Show 20 more");
  await h.page.locator('.v2 [data-a="more"]').click();
  assert.equal(await text(h, ".v2 .tb-foot"), "40 of 318");
  await h.page.locator(".v2 .tb-scroll").evaluate((e) => void (e.scrollTop = 0));
  for (let i = 0; i < 14; i++) await h.page.locator('.v2 [data-a="more"]').click();
  await h.page.waitForFunction(() => document.querySelector('.v2 [data-a="more"]') === null);
  assert.equal(await text(h, ".v2 .tb-foot"), "318 of 318");
  assert.deepEqual(h.errors, []);
  await h.close();
});
