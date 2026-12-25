// The shared table in a real browser, on its demo surface: columns from the width, sort, find, windowing for thousands, editing in place, the Source popover, the keyboard, and the empty and loading states.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";
import { columnsFor, compareCells, filterRows, sortRows, windowRange } from "./columns.ts";
import type { TableColumn, TableRow } from "./types.ts";

after(closeBrowser);
const open = (o: Parameters<typeof openSurface>[1] = {}): Promise<Harness> => openSurface(import.meta.dirname, o);
const count = (h: Harness, sel: string): Promise<number> => h.page.locator(sel).count();
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const cellSel = (r: number, c: number): string => `.v2 .tb-c[data-r="${r}"][data-c="${c}"]`;
const ready = async (h: Harness): Promise<void> => {
  await h.page.waitForSelector(".v2 .tb-tr");
};

const COLS: TableColumn[] = [
  { key: "a", title: "A", min: 100 },
  { key: "b", title: "B", min: 100, drop: 3 },
  { key: "c", title: "C", min: 100, drop: 2 },
  { key: "d", title: "D", min: 100, drop: 1 },
];

test("the pure parts: columns that fit by width, ordering, matching, and the rows in a window", () => {
  assert.deepEqual(columnsFor(COLS, 10000).map((c) => c.key), ["a", "b", "c", "d"]);
  assert.deepEqual(columnsFor(COLS, 250).map((c) => c.key), ["a", "d"], "the first column stays, then the lowest drop number");
  assert.deepEqual(columnsFor(COLS, 130).map((c) => c.key), ["a"], "never fewer than the first column");
  assert.ok(compareCells(2, 10) < 0 && compareCells("item 2", "item 10") < 0 && compareCells("", "a") > 0);
  const rows: TableRow[] = [{ id: "1", a: "Tidewater" }, { id: "2", a: "Granite" }, { id: "3", a: "Cedar" }];
  assert.deepEqual(sortRows(rows, { key: "a", dir: 1 }).map((r) => r.id), ["3", "2", "1"]);
  assert.deepEqual(sortRows(rows, { key: "a", dir: -1 }).map((r) => r.id), ["1", "2", "3"]);
  assert.deepEqual(filterRows(rows, COLS, "gran").map((r) => r.id), ["2"]);
  assert.deepEqual(windowRange(5000, 40, 0, 400, 5), { start: 0, end: 15 });
  assert.deepEqual(windowRange(5000, 40, 40000, 400, 5), { start: 995, end: 1015 });
  assert.deepEqual(windowRange(0, 40, 0, 400), { start: 0, end: 0 });
});

test("318 rows draw in a window, with a count, light and dark", async () => {
  for (const theme of ["light", "dark"] as const) {
    const h = await open({ theme });
    await ready(h);
    const n = await count(h, ".v2 .tb-tr");
    assert.ok(n > 5 && n < 60, `rows in the DOM: ${n}`);
    assert.equal(await text(h, ".v2 .tb-foot"), "318 of 318");
    assert.equal(await count(h, ".v2 .tb-hc"), 5);
    assert.deepEqual(h.errors, []);
    await h.close();
  }
});

test("5,000 rows stay windowed (under 200 in the DOM) and the last row is reachable by scrolling", async () => {
  const h = await open({ start: ["rows=5000"] });
  await ready(h);
  assert.ok((await count(h, ".v2 .tb-tr")) < 200);
  await h.page.evaluate(() => {
    const s = document.querySelector(".v2 .tb-scroll");
    if (s) s.scrollTop = s.scrollHeight;
  });
  await h.page.waitForFunction(() => document.querySelector(".v2")?.textContent?.includes(" 5000"));
  assert.ok((await count(h, ".v2 .tb-tr")) < 200);
  assert.equal(await text(h, ".v2 .tb-foot"), "5000 of 5000");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("columns are decided from the visible width", async () => {
  const wide = await open({ size: { width: 1280, height: 700 } });
  await ready(wide);
  assert.equal(await count(wide, ".v2 .tb-hc"), 5);
  await wide.close();
  const narrow = await open({ size: { width: 420, height: 700 } });
  await ready(narrow);
  const titles = await narrow.page.locator(".v2 .tb-hc").allInnerTexts();
  assert.ok(titles.length < 5 && titles[0]?.startsWith("Customer"), titles.join(","));
  await narrow.close();
});

test("a header press sorts up, then down, then back to the given order", async () => {
  const h = await open();
  await ready(h);
  const first = async (): Promise<string> => text(h, ".v2 .tb-tr .tb-c");
  const given = await first();
  await h.page.locator(".v2 .tb-th").first().click();
  assert.equal(await h.page.locator(".v2 .tb-hc").first().getAttribute("aria-sort"), "ascending");
  const up = await first();
  await h.page.locator(".v2 .tb-th").first().click();
  assert.equal(await h.page.locator(".v2 .tb-hc").first().getAttribute("aria-sort"), "descending");
  assert.notEqual(await first(), up);
  await h.page.locator(".v2 .tb-th").first().click();
  assert.equal(await h.page.locator(".v2 .tb-hc").first().getAttribute("aria-sort"), "none");
  assert.equal(await first(), given);
  await h.close();
});

test("the composer's words filter the rows, and nothing matching says so in plain words", async () => {
  const h = await open();
  await ready(h);
  assert.equal(await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("Tidewater")), true);
  await h.page.waitForFunction(() => document.querySelector(".v2 .tb-foot")?.textContent !== "318 of 318");
  assert.ok((await text(h, ".v2 .tb-foot")).endsWith("of 318"));
  await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("zzzzqq"));
  await h.page.waitForFunction(() => document.querySelector(".v2-table")?.getAttribute("data-state") === "nomatch");
  assert.equal(await text(h, ".v2 .tb-msg"), "Nothing matches. Try a shorter word.");
  await h.close();
});

test("loading and empty say so in plain words and draw no rows", async () => {
  const l = await open({ start: ["loading"] });
  await l.page.waitForSelector('.v2-table[data-state="loading"]');
  assert.equal(await count(l, '.v2 .tb-msg .v2-shape.rows[aria-busy="true"] i'), 5);
  assert.equal(await text(l, ".v2 .tb-msg"), "");
  assert.equal(await count(l, ".v2 .tb-tr"), 0);
  await l.close();
  const e = await open({ start: ["empty"] });
  await e.page.waitForSelector('.v2-table[data-state="empty"]');
  assert.equal(await text(e, ".v2 .tb-msg"), "Nothing here yet.");
  await e.close();
});

test("the keyboard: arrows move between cells, Home and End go to the ends, Enter opens a row that cannot be edited", async () => {
  const h = await open();
  await ready(h);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("ArrowDown");
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-r")), "1");
  await h.page.keyboard.press("ArrowRight");
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-c")), "1");
  await h.page.keyboard.press("End");
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-c")), "4");
  await h.page.keyboard.press("Home");
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-c")), "0");
  await h.page.keyboard.press("Control+End");
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-r")), "317");
  await h.page.locator(cellSel(317, 0)).press("Control+Home");
  await h.page.locator(cellSel(0, 0)).press("ArrowRight");
  await h.page.keyboard.press("ArrowRight");
  await h.page.keyboard.press("ArrowRight");
  await h.page.keyboard.press("Enter");
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "customer", id: "r0" });
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("editing in place: Enter, type, Enter saves through onEdit; a refusal stays on screen and Escape leaves", async () => {
  const h = await open();
  await ready(h);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Enter");
  await h.page.keyboard.press("Control+A");
  await h.page.keyboard.type("Renamed Co");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(`${cellSel(0, 0)}:has-text("Renamed Co")`);
  assert.deepEqual((await h.acts()).at(-1), { a: "table.edit", input: { id: "r0", key: "name", value: "Renamed Co" } });
  await h.page.keyboard.press("ArrowDown");
  await h.page.keyboard.press("Enter");
  await h.page.keyboard.press("Control+A");
  await h.page.keyboard.type("fail");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".v2 .tb-err");
  assert.equal(await text(h, ".v2 .tb-err"), "That value is not allowed here.");
  assert.equal(await count(h, ".v2 .tb-ed"), 1, "still editing");
  await h.page.keyboard.press("Escape");
  assert.equal(await count(h, ".v2 .tb-ed"), 0);
  assert.notEqual(await text(h, cellSel(1, 0)), "fail");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a number column keeps numbers, and Tab saves and moves right", async () => {
  const h = await open();
  await ready(h);
  await h.page.locator(cellSel(0, 2)).click();
  await h.page.keyboard.type("42");
  await h.page.keyboard.press("Tab");
  await h.page.waitForSelector(`${cellSel(0, 2)}:has-text("42")`);
  assert.deepEqual((await h.acts()).at(-1), { a: "table.edit", input: { id: "r0", key: "seats", value: "42" } });
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-c")), "3");
  await h.close();
});

test("the Source popover: S opens it for a value that has one, Escape closes it and the focus returns", async () => {
  const h = await open();
  await ready(h);
  await h.page.locator(cellSel(0, 1)).click();
  await h.page.keyboard.press("s");
  assert.equal(await count(h, ".v2 .tb-pop"), 0, "a column with no source says nothing");
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("s");
  await h.page.waitForSelector(".v2 .tb-pop");
  assert.ok((await text(h, ".v2 .tb-pop")).includes("Typed by Priya."));
  await h.page.locator(".v2 .tb-pop .tb-pb").first().click();
  assert.deepEqual((await h.log()).at(-1)?.v, { type: "history", id: "r0" });
  await h.page.keyboard.press("Escape");
  assert.equal(await count(h, ".v2 .tb-pop"), 0);
  assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-r")), "0");
  await h.close();
});

test("values from outside are text: markup typed into a cell is shown, never run", async () => {
  const h = await open();
  await ready(h);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Enter");
  await h.page.keyboard.press("Control+A");
  await h.page.keyboard.type('<img src=x onerror="window.__pwn=1">');
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(`${cellSel(0, 0)}:has-text("<img")`);
  assert.equal(await count(h, ".v2 .tb-body img"), 0);
  assert.equal(await h.page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
  await h.close();
});

test("unmount leaves nothing behind", async () => {
  const h = await open();
  await ready(h);
  await h.page.evaluate(() => (window as unknown as { __surface: { unmount(): void } }).__surface.unmount());
  assert.equal(await h.page.evaluate(() => document.querySelector(".v2")?.childElementCount), 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});
