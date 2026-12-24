// Behaviours the data grid had before it moved onto the shared table, each now a table option, in a real browser on the demo surface: type-ahead in a choice cell, the note under the
// current cell, a change by someone else while a cell is open (the person's text is kept), the history from the keyboard and the right button, and a group's Show more.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";

after(closeBrowser);
const open = (start: string[]): Promise<Harness> => openSurface(import.meta.dirname, { start });
const count = (h: Harness, sel: string): Promise<number> => h.page.locator(sel).count();
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const cellSel = (r: number, c: number): string => `.v2 .tb-c[data-r="${r}"][data-c="${c}"]`;
const ready = async (h: Harness): Promise<void> => {
  await h.page.waitForSelector(".v2 .tb-tr");
};
const edits = async (h: Harness): Promise<Array<{ a: string; input: unknown }>> => (await h.acts()).filter((a) => a.a === "table.edit");
const push = (h: Harness, id: string, key: string, value: string, by: string): Promise<unknown> =>
  h.page.evaluate((x) => (window as unknown as { __v2: { provider: { act(n: string, i: unknown): Promise<unknown> } } }).__v2.provider.act("table.push-external", x), { id, key, value, by });

test("type-ahead: typing narrows the choices, the arrows move, Return picks, Escape leaves", async () => {
  const h = await open(["typeahead"]);
  await ready(h);
  await h.page.locator(cellSel(1, 1)).click();
  await h.page.keyboard.press("Enter");
  assert.equal(await count(h, ".v2 .tb-opt"), 3, "all choices before typing");
  await h.page.keyboard.type("bu");
  assert.deepEqual(await h.page.locator(".v2 .tb-opt").allInnerTexts(), ["Business"]);
  await h.page.keyboard.press("Escape");
  assert.equal(await count(h, ".v2 .tb-opts"), 0);
  assert.equal((await edits(h)).length, 0, "Escape writes nothing");
  await h.page.keyboard.press("Enter");
  await h.page.keyboard.press("Control+A");
  await h.page.keyboard.type("t");
  assert.deepEqual(await h.page.locator(".v2 .tb-opt").allInnerTexts(), ["Team", "Starter"], "starts with first, then contains");
  await h.page.keyboard.press("ArrowDown");
  assert.equal(await text(h, ".v2 .tb-opt.on"), "Starter");
  await h.page.keyboard.press("Enter");
  assert.deepEqual((await edits(h)).at(-1)?.input, { id: "r1", key: "plan", value: "Starter" });
  assert.equal(await count(h, ".v2 .tb-opts"), 0);
  await h.page.keyboard.press("Enter");
  await h.page.keyboard.type("zzz");
  assert.equal(await text(h, ".v2 .tb-opt.none"), "Nothing matches.");
  await h.page.keyboard.press("Enter");
  assert.equal(await count(h, ".v2 .tb-opts"), 1, "Return with no match keeps the list open");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a press on a choice picks it", async () => {
  const h = await open(["typeahead"]);
  await ready(h);
  await h.page.locator(cellSel(0, 1)).click();
  await h.page.keyboard.press("Enter");
  await h.page.locator('.v2 .tb-opt[data-v="Business"]').click();
  assert.deepEqual((await edits(h)).at(-1)?.input, { id: "r0", key: "plan", value: "Business" });
  await h.close();
});

test("a note under the current cell: set as text, only for the cell the cursor is on", async () => {
  const h = await open(["note"]);
  await ready(h);
  assert.equal(await count(h, ".v2 .tb-note"), 0, "nothing before a cell is chosen");
  await h.page.locator(cellSel(0, 3)).click();
  assert.equal(await text(h, ".v2 .tb-note"), "Priya keeps this row up to date.");
  assert.equal(await h.page.locator(".v2 .tb-note").first().getAttribute("role"), "note");
  await h.page.locator(cellSel(0, 0)).click();
  assert.equal(await count(h, ".v2 .tb-note"), 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a change by someone else while a cell is open: the person's text is kept, with Keep mine and Take theirs", async () => {
  const h = await open(["clash"]);
  await ready(h);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Enter");
  await h.page.locator(".v2 .tb-ed").fill("My edit");
  await push(h, "r0", "name", "<b>Their value</b>", "Otto");
  await h.page.waitForSelector(".v2 .tb-clash");
  assert.equal(await text(h, ".v2 .tb-cl"), "Otto changed this to <b>Their value</b>", "shown as text");
  assert.equal(await count(h, ".v2 .tb-clash b"), 0);
  assert.equal(await h.page.locator(".v2 .tb-ed").inputValue(), "My edit", "the person's text is not lost");
  await h.page.locator('.v2 [data-a="keep"]').click();
  assert.equal(await count(h, ".v2 .tb-clash"), 0);
  assert.equal(await h.page.locator(".v2 .tb-ed").inputValue(), "My edit");
  await h.page.keyboard.press("Enter");
  assert.deepEqual((await edits(h)).at(-1)?.input, { id: "r0", key: "name", value: "My edit" }, "the person's edit wins");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("Take theirs replaces the text; saving it changes nothing", async () => {
  const h = await open(["clash"]);
  await ready(h);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Enter");
  await h.page.locator(".v2 .tb-ed").fill("My edit");
  await push(h, "r0", "name", "Their value", "Otto");
  await h.page.waitForSelector(".v2 .tb-clash");
  await h.page.locator('.v2 [data-a="take"]').click();
  assert.equal(await h.page.locator(".v2 .tb-ed").inputValue(), "Their value");
  assert.equal(await count(h, ".v2 .tb-clash"), 0);
  await h.page.keyboard.press("Enter");
  assert.equal((await edits(h)).length, 0, "their value is already the row's value");
  assert.equal(await text(h, cellSel(0, 0)), "Their value");
  await h.close();
});

test("a change to a cell nobody has open just shows, and two agreeing values raise no question", async () => {
  const h = await open(["clash"]);
  await ready(h);
  await push(h, "r2", "name", "Quiet change", "Otto");
  await h.page.waitForFunction(() => document.querySelector(".v2")?.textContent?.includes("Quiet change") === true);
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Enter");
  await h.page.locator(".v2 .tb-ed").fill("Same words");
  await push(h, "r0", "name", "Same words", "Otto");
  await h.page.waitForTimeout(150);
  assert.equal(await count(h, ".v2 .tb-clash"), 0);
  await h.close();
});

test("history from the keyboard and the right button, as a held press gives it", async () => {
  const h = await open(["hold"]);
  await ready(h);
  const holds = async (): Promise<number> => (await h.log()).filter((e) => e.kind === "action" && e.v["type"] === "hold").length;
  await h.page.locator(cellSel(0, 0)).click();
  await h.page.keyboard.press("Alt+h");
  assert.equal(await holds(), 1, "Alt H");
  await h.page.keyboard.press("ContextMenu");
  assert.equal(await holds(), 2, "the menu key");
  await h.page.keyboard.press("Shift+F10");
  assert.equal(await holds(), 3, "Shift F10");
  await h.page.locator(cellSel(2, 0)).click({ button: "right" });
  assert.equal(await holds(), 4, "the right button");
  assert.deepEqual((await h.log()).filter((e) => e.kind === "action" && e.v["type"] === "hold").at(-1)?.v, { type: "hold", id: "r2", key: "name" });
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a group with a page size shows that many rows and a Show more line inside the group", async () => {
  const h = await open(["group", "gpages"]);
  await ready(h);
  assert.equal(await count(h, ".v2 .tb-tr"), 9);
  assert.equal(await count(h, ".v2 .tb-gm"), 3);
  assert.equal(await text(h, ".v2 .tb-gm button"), "Show 3 more");
  await h.page.locator(".v2 .tb-gm button").first().click();
  assert.equal(await count(h, ".v2 .tb-tr"), 12);
  assert.match(await text(h, ".v2 .tb-gh"), /Starter, 106/, "the header still counts every row");
  assert.deepEqual(h.errors, []);
  await h.close();
});
