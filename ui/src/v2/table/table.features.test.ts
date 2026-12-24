// The shared table's options, each in a real browser on the demo surface: cell marks, detail blocks of their own height, groups, selection blocks, drag-fill, paste, copy and undo.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";
import { buildLayout, windowItems, type GroupInfo } from "./layout.ts";
import { commitRedo, commitUndo, newHistory, peekRedo, peekUndo, record } from "./history.ts";
import { fillTarget, parseMatrix } from "./transfer.ts";

after(closeBrowser);
const open = (start: string[], o: Parameters<typeof openSurface>[1] = {}): Promise<Harness> => openSurface(import.meta.dirname, { ...o, start });
const count = (h: Harness, sel: string): Promise<number> => h.page.locator(sel).count();
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const cellSel = (r: number, c: number): string => `.v2 .tb-c[data-r="${r}"][data-c="${c}"]`;
const ready = async (h: Harness): Promise<void> => {
  await h.page.waitForSelector(".v2 .tb-tr, .v2 .tb-gh");
};
const rowTop = async (h: Harness, id: string): Promise<string> => (await h.page.locator(`.v2 .tb-tr[data-id="${id}"]`).evaluate((e) => (e as HTMLElement).style.top)) ?? "";

test("the pure parts: a layout of groups, rows and details, and the window found by bisection", () => {
  const groups: GroupInfo[] = [
    { value: "A", label: "A", count: 3, collapsed: false, from: 0, n: 3, hidden: 0 },
    { value: "B", label: "B", count: 2, collapsed: true, from: 3, n: 0, hidden: 0 },
  ];
  const l = buildLayout({ rowH: 40, count: 3, groups, isOpen: (ri) => ri === 1, detail: () => 100 });
  assert.deepEqual(l.items.map((i) => i.k), ["group", "row", "row", "detail", "row", "group"]);
  assert.deepEqual(l.tops, [0, 40, 80, 120, 220, 260]);
  assert.equal(l.total, 300);
  assert.deepEqual(l.rowItem, [1, 2, 4]);
  assert.deepEqual(windowItems(l, 0, 50, 0), { start: 0, end: 2 });
  assert.deepEqual(windowItems(l, 130, 50, 0), { start: 3, end: 4 }, "a window inside a detail block holds just that block");
  assert.deepEqual(windowItems(l, 0, 1000, 0), { start: 0, end: 6 });
  const big = buildLayout({ rowH: 40, count: 5000, groups: [], isOpen: (ri) => ri % 50 === 0, detail: () => 64 });
  const w = windowItems(big, 100000, 600, 240);
  assert.ok(w.end - w.start < 40 && w.start > 0);
});

test("the pure parts: a clipboard matrix, the cells a fill drag would write, and the history's two lists", () => {
  assert.deepEqual(parseMatrix("a\tb\r\nc\td\r\n"), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseMatrix("one"), [["one"]]);
  const from = { r0: 2, c0: 1, r1: 3, c1: 2 };
  assert.deepEqual(fillTarget(from, { r: 6, c: 2 }), { r0: 4, r1: 6, c0: 1, c1: 2 });
  assert.deepEqual(fillTarget(from, { r: 0, c: 1 }), { r0: 0, r1: 1, c0: 1, c1: 2 });
  assert.deepEqual(fillTarget(from, { r: 3, c: 5 }), { c0: 3, c1: 5, r0: 2, r1: 3 });
  assert.equal(fillTarget(from, { r: 2, c: 2 }), null);
  const h = newHistory();
  record(h, [{ rowId: "a", key: "k", before: "1", after: "2" }, { rowId: "b", key: "k", before: "x", after: "x" }]);
  assert.equal(h.done[0]?.length, 1, "a change that changes nothing is left out");
  assert.deepEqual(peekUndo(h), [{ rowId: "a", key: "k", before: "2", after: "1" }]);
  commitUndo(h);
  assert.equal(h.done.length, 0);
  assert.deepEqual(peekRedo(h), [{ rowId: "a", key: "k", before: "1", after: "2" }]);
  commitRedo(h);
  record(h, [{ rowId: "a", key: "k", before: "2", after: "3" }]);
  assert.equal(h.undone.length, 0, "a new change clears the redo list");
});

test("cell marks: a class, a word at the end of the cell and a title", async () => {
  const h = await open(["marks"]);
  await ready(h);
  assert.equal(await count(h, ".v2 .tb-td.edited"), 1);
  assert.equal(await text(h, ".v2 .tb-td.edited .tb-ov"), "Jordan");
  assert.equal(await h.page.locator(".v2 .tb-td.edited .tb-c").getAttribute("title"), "Changed by Jordan today");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("detail blocks: a press opens one of its own height and the rows below move down; Alt with the arrows does the same", async () => {
  const h = await open(["detail"]);
  await ready(h);
  assert.equal(await count(h, '.v2 .tb-tr[data-id="r1"] .tb-dx'), 1);
  assert.equal(await count(h, '.v2 .tb-tr[data-id="r2"] .tb-dx'), 0, "the row with no detail has no handle");
  assert.equal(await rowTop(h, "r1"), "40px");
  await h.page.locator('.v2 .tb-tr[data-id="r0"] .tb-dx').click();
  await h.page.waitForSelector(".v2 .tb-dr");
  assert.ok((await text(h, ".v2 .tb-dr")).startsWith("Notes for "));
  assert.equal(await rowTop(h, "r1"), "104px");
  assert.deepEqual((await h.log()).at(-1)?.v, { type: "detail", id: "r0", open: true });
  await h.page.locator(cellSel(1, 0)).click();
  await h.page.keyboard.press("Alt+ArrowDown");
  await h.page.waitForFunction(() => document.querySelectorAll(".v2 .tb-dr").length === 2);
  const tall = await h.page.locator(".v2 .tb-dr").nth(1).evaluate((e) => (e as HTMLElement).style.height);
  assert.equal(tall, "120px");
  await h.page.keyboard.press("Alt+ArrowUp");
  await h.page.waitForFunction(() => document.querySelectorAll(".v2 .tb-dr").length === 1);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("groups: a header for each value with its count; a press folds it; 5,000 rows with groups and details stay windowed", async () => {
  const h = await open(["group"]);
  await ready(h);
  assert.ok((await text(h, ".v2 .tb-gt")).startsWith("Starter, 106"));
  const before = await count(h, ".v2 .tb-tr");
  await h.page.locator(".v2 .tb-gt").first().click();
  await h.page.waitForFunction(() => document.querySelector(".v2 .tb-gt")?.getAttribute("aria-expanded") === "false");
  assert.ok((await count(h, ".v2 .tb-tr")) < before);
  assert.equal(await text(h, ".v2 .tb-foot"), "318 of 318", "folded rows still count");
  assert.deepEqual((await h.log()).at(-1)?.v, { type: "group", value: "Starter", collapsed: true });
  assert.equal(await count(h, ".v2 .tb-gh"), 2, "folded, the next header is the second thing on screen and the third is far below the window");
  await h.close();
  const big = await open(["group", "detail", "rows=5000"]);
  await ready(big);
  assert.ok((await count(big, ".v2 .tb-tr, .v2 .tb-gh, .v2 .tb-dr")) < 200);
  await big.page.evaluate(() => {
    const s = document.querySelector(".v2 .tb-scroll");
    if (s) s.scrollTop = s.scrollHeight;
  });
  await big.page.waitForFunction(() => document.querySelector(".v2")?.textContent?.includes(" 5000"));
  assert.ok((await count(big, ".v2 .tb-tr, .v2 .tb-gh, .v2 .tb-dr")) < 200);
  assert.deepEqual(big.errors, []);
  await big.close();
});

test("selection blocks: drag over cells, shift with the arrows, Escape clears; the caller is told each time", async () => {
  const h = await open(["select"]);
  await ready(h);
  await h.page.locator(cellSel(0, 0)).dragTo(h.page.locator(cellSel(2, 1)));
  assert.equal(await count(h, ".v2 .tb-td.sel"), 6);
  const sel = (await h.log()).filter((e) => e.kind === "action" && e.v["type"] === "select").at(-1)?.v["block"];
  assert.deepEqual(sel, { r0: 0, c0: 0, r1: 2, c1: 1, rowIds: ["r0", "r1", "r2"], keys: ["name", "plan"] });
  await h.page.locator(cellSel(5, 2)).click();
  assert.equal(await count(h, ".v2 .tb-td.sel"), 1);
  await h.page.keyboard.press("Shift+ArrowDown");
  await h.page.keyboard.press("Shift+ArrowRight");
  assert.equal(await count(h, ".v2 .tb-td.sel"), 4);
  await h.page.keyboard.press("Escape");
  assert.equal(await count(h, ".v2 .tb-td.sel"), 0);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Control+A");
  assert.equal(await count(h, ".v2 .tb-td.sel"), (await count(h, ".v2 .tb-tr")) * 5);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("drag-fill: the handle on the selection copies it into the cells it is dragged over, Ctrl D fills down, and Ctrl Z takes each back", async () => {
  const h = await open(["fill", "undo"]);
  await ready(h);
  const first = await text(h, cellSel(0, 0));
  const fourth = await text(h, cellSel(3, 0));
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.locator(".v2 .tb-fh").dragTo(h.page.locator(cellSel(3, 0)));
  await h.page.waitForFunction((v) => document.querySelector('.v2 .tb-c[data-r="3"][data-c="0"]')?.textContent === v, first);
  assert.equal(await text(h, cellSel(1, 0)), first);
  assert.equal(await count(h, ".v2 .tb-td.sel"), 4, "the selection grows over what was filled");
  assert.equal((await h.acts()).filter((a) => a.a === "table.edit").length, 3);
  await h.page.keyboard.press("Control+z");
  await h.page.waitForFunction((v) => document.querySelector('.v2 .tb-c[data-r="3"][data-c="0"]')?.textContent === v, fourth);
  assert.notEqual(await text(h, cellSel(1, 0)), first);
  await h.page.keyboard.press("Control+Shift+z");
  await h.page.waitForFunction((v) => document.querySelector('.v2 .tb-c[data-r="3"][data-c="0"]')?.textContent === v, first);
  await h.page.locator(cellSel(5, 1)).dragTo(h.page.locator(cellSel(7, 1)));
  const plan = await text(h, cellSel(5, 1));
  await h.page.keyboard.press("Control+d");
  await h.page.waitForFunction((v) => document.querySelector('.v2 .tb-c[data-r="7"][data-c="1"]')?.textContent === v, plan);
  assert.equal(await text(h, cellSel(6, 1)), plan);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("paste: a matrix from the clipboard lands from the current cell, clipped to the table, and one undo takes it all back", async () => {
  const h = await open(["paste", "undo"]);
  await ready(h);
  await h.page.locator(cellSel(1, 0)).click();
  await h.page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "Harbor Dental\tTeam\t14\nLantern Hill\tStarter\t3\n");
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await h.page.waitForFunction(() => document.querySelector('.v2 .tb-c[data-r="2"][data-c="2"]')?.textContent === "3");
  assert.equal(await text(h, cellSel(1, 0)), "Harbor Dental");
  assert.equal(await text(h, cellSel(1, 1)), "Team");
  assert.equal(await text(h, cellSel(1, 2)), "14");
  assert.equal(await text(h, cellSel(2, 0)), "Lantern Hill");
  assert.equal(await count(h, ".v2 .tb-td.sel"), 6);
  await h.page.keyboard.press("Control+z");
  await h.page.waitForFunction(() => document.querySelector('.v2 .tb-c[data-r="1"][data-c="0"]')?.textContent !== "Harbor Dental");
  assert.notEqual(await text(h, cellSel(2, 0)), "Lantern Hill");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("copy: the selected cells go to the clipboard as text, tab and line separated", async () => {
  const h = await open(["select"]);
  await ready(h);
  await h.page.locator(cellSel(0, 0)).dragTo(h.page.locator(cellSel(1, 1)));
  const out = await h.page.evaluate(() => {
    const dt = new DataTransfer();
    document.activeElement?.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
    return dt.getData("text/plain");
  });
  const lines = out.split("\n");
  assert.equal(lines.length, 2);
  assert.equal(lines[0]?.split("\t").length, 2);
  assert.ok(lines[0]?.startsWith(await text(h, cellSel(0, 0))));
  await h.close();
});

test("undo of an edit made in the cell: Ctrl Z restores the old value, the caller hears the counts", async () => {
  const h = await open(["undo"]);
  await ready(h);
  const old = await text(h, cellSel(0, 0));
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Enter");
  await h.page.keyboard.press("Control+A");
  await h.page.keyboard.type("Changed Co");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(`${cellSel(0, 0)}:has-text("Changed Co")`);
  assert.deepEqual((await h.log()).filter((e) => e.v["type"] === "history-state").at(-1)?.v, { type: "history-state", undo: 1, redo: 0 });
  await h.page.keyboard.press("Control+z");
  await h.page.waitForSelector(`${cellSel(0, 0)}:has-text("${old}")`);
  assert.deepEqual((await h.log()).filter((e) => e.v["type"] === "history-state").at(-1)?.v, { type: "history-state", undo: 0, redo: 1 });
  await h.page.keyboard.press("Control+y");
  await h.page.waitForSelector(`${cellSel(0, 0)}:has-text("Changed Co")`);
  assert.deepEqual(h.errors, []);
  await h.close();
});
