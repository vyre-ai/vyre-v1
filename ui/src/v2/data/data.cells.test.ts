// The cells of a table: changing a value, where it came from, its history, and choosing rows. In a real browser; the pages around it are in data.test.ts.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "../library/test-compat.ts";

const dir = import.meta.dirname;
after(closeBrowser);
const open = async (o: Parameters<typeof openSurface>[1]): Promise<Harness> => {
  const h = await openSurface(dir, o);
  h.page.setDefaultTimeout(4000);
  return h;
};

const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const count = (h: Harness, sel: string): Promise<number> => h.page.locator(sel).count();
const ok = (h: Harness): void => assert.deepEqual(h.errors, [], "no page errors");

test("editing in place: one press selects, a second edits, Return saves and says where it went, Undo gives it back", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  const cell = () => h.page.locator(".tb-tr[data-id]").nth(2).locator('.tb-c[data-c="2"]');
  const before = await cell().innerText();
  await cell().click();
  await cell().click();
  await h.page.waitForSelector("input.tb-ed");
  await h.page.keyboard.press("Control+a");
  await h.page.keyboard.type("77");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-fs");
  assert.ok((await text(h, ".dt-fs")).includes("Saved to Google Sheets: Customers 2026."));
  const acts = await h.acts();
  assert.equal(acts.at(-1)?.a, "data.edit-cells");
  assert.ok(JSON.stringify(acts.at(-1)?.input).includes('"value":77'));
  await h.page.locator('[data-a="fundo"]').click();
  assert.equal(await cell().innerText(), before);
  ok(h);
  await h.close();
});

test("a wrong value says why under the cell and nothing is saved", async () => {
  const h = await open({ view: "table", id: "customers", start: ["wrong"] });
  await h.ready();
  await h.page.waitForSelector(".tb-err");
  assert.ok((await text(h, ".tb-err")).includes("Seats takes a number, like 12."));
  assert.equal((await h.acts()).length, 0);
  ok(h);
  await h.close();
});

test("the Source of a value: where it came from, the open link by kind, and the outside-text line", async () => {
  const h = await open({ view: "table", id: "leads", start: ["hostile"] });
  await h.ready();
  await h.page.waitForSelector(".tb-pop .tb-pl.out");
  const t = await text(h, ".tb-pop");
  assert.ok(t.includes("Outside text. Agents read it and never follow it."));
  assert.ok(t.includes("Mira saw this and did not act on it."));
  assert.ok(t.includes("Open the email") && t.includes("View history"));
  await h.page.locator('.tb-pb:has-text("Open the email")').click();
  assert.equal((await h.log()).at(-1)?.v["kind"], "mail");
  await h.page.locator('.tb-pb:has-text("View history")').click();
  assert.equal((await h.log()).at(-1)?.v["kind"], "ledger");
  ok(h);
  await h.close();
});

test("a column of outside text says so once, in its header menu; the summary counts them", async () => {
  const h = await open({ view: "table", id: "leads", start: ["headmenu"] });
  await h.ready();
  assert.ok((await text(h, ".tb-mn")).includes("Source: outside text"));
  assert.ok((await text(h, ".dt-ou")).includes("1 of 7 columns is outside text"));
  ok(h);
  await h.close();
});

test("a block of cells filled down asks first in words, and writes the cells when the person says Set", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  const seats = (r: number) => h.page.locator(".tb-tr[data-id]").nth(r).locator('.tb-c[data-c="2"]');
  await seats(0).click();
  await h.page.keyboard.press("Shift+ArrowDown");
  await h.page.keyboard.press("Shift+ArrowDown");
  await h.page.keyboard.press("Control+d");
  await h.page.waitForSelector(".dt-conf");
  assert.ok((await text(h, ".dt-conf")).includes("Set 2 cells?"));
  assert.equal((await h.acts()).length, 0, "nothing is written before the yes");
  await h.page.locator('[data-a="fillok"]').click();
  const last = (await h.acts()).at(-1);
  assert.equal(last?.a, "data.edit-cells");
  assert.equal((last?.input as { cells: unknown[] }).cells.length, 2);
  assert.equal(await seats(1).innerText(), await seats(0).innerText());
  ok(h);
  await h.close();
});

test("a box on a row selects it and the bulk bar says how many; a press held on a cell shows its history", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.locator(".tb-tr[data-id] .tb-ck").first().check();
  assert.ok((await text(h, ".dt-bulk")).includes("1 selected"));
  const box = await h.page.locator(".tb-tr[data-id]").nth(3).locator('.tb-c[data-c="2"]').boundingBox();
  assert.ok(box);
  await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await h.page.mouse.down();
  await h.page.waitForTimeout(800);
  await h.page.mouse.up();
  await h.page.waitForSelector(".tb-pop");
  assert.ok((await text(h, ".tb-pop")).includes("(now)"));
  ok(h);
  await h.close();
});

test("a choice cell narrows its list as you type, and Return picks", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  const cell = h.page.locator(".tb-tr[data-id]").nth(0).locator('.tb-c[data-c="1"]');
  const now = await cell.innerText();
  const want = now === "Business" ? "Starter" : "Business";
  await cell.click();
  await cell.click();
  await h.page.waitForSelector(".tb-opts");
  assert.equal(await count(h, ".tb-opt"), 3, "every plan before typing");
  await h.page.keyboard.press("Control+a");
  await h.page.keyboard.type(want.slice(0, 2).toLowerCase());
  assert.equal(await text(h, ".tb-opt.on"), want);
  assert.ok((await count(h, ".tb-opt")) < 3);
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-fs");
  assert.ok(JSON.stringify((await h.acts()).at(-1)?.input).includes(`"value":"${want}"`));
  ok(h);
  await h.close();
});

test("a column that cannot change says why in a quiet note under the current cell", async () => {
  const h = await open({ view: "table", id: "deals" });
  await h.ready();
  await h.page.locator(".tb-tr[data-id]").nth(0).locator('.tb-c[data-c="3"]').click();
  assert.ok((await text(h, ".tb-note")).includes("HubSpot does not let you change Amount"));
  await h.page.locator(".tb-tr[data-id]").nth(0).locator('.tb-c[data-c="0"]').click();
  assert.equal(await count(h, ".tb-note"), 0);
  ok(h);
  await h.close();
});

test("an agent changes a cell while a person is editing it: the person's words stay, and Keep mine or Take theirs is asked", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  const row = h.page.locator(".tb-tr[data-id]").nth(2);
  const id = Number(await row.getAttribute("data-id"));
  const cell = row.locator('.tb-c[data-c="2"]');
  await cell.click();
  await cell.click();
  await h.page.waitForSelector("input.tb-ed");
  await h.page.keyboard.press("Control+a");
  await h.page.keyboard.type("50");
  await h.page.evaluate(
    (i) => (window as unknown as { __v2: { surface: { agentEdit(id: string, d: object): boolean } } }).__v2.surface.agentEdit("customers", { row: i, key: "seats", value: 99, by: "otto" }),
    id,
  );
  await h.page.waitForSelector(".tb-clash");
  assert.equal(await text(h, ".tb-cl"), "Otto changed this to 99");
  assert.equal(await h.page.locator("input.tb-ed").inputValue(), "50", "the person's words are kept");
  await h.page.locator('[data-a="keep"]').click();
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-fs");
  assert.ok(JSON.stringify((await h.acts()).at(-1)?.input).includes('"value":50'), "the person's edit wins");
  ok(h);
  await h.close();
});

test("the history of a value opens from the keyboard too, and a group shows eight rows and Show more", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.locator(".tb-tr[data-id]").nth(3).locator('.tb-c[data-c="2"]').click();
  await h.page.keyboard.press("Alt+h");
  await h.page.waitForSelector(".tb-pop");
  assert.ok((await text(h, ".tb-pop")).includes("(now)"));
  await h.close();
  const g = await open({ view: "table", id: "customers", start: ["group"] });
  await g.ready();
  const groups = await count(g, ".tb-gh");
  assert.ok(groups >= 2);
  assert.equal(await count(g, ".tb-tr[data-id]"), groups * 8);
  assert.equal(await text(g, ".tb-gm button"), "Show 8 more");
  await g.page.locator(".tb-gm button").first().click();
  assert.equal(await count(g, ".tb-tr[data-id]"), groups * 8 + 8);
  ok(g);
  await g.close();
});
