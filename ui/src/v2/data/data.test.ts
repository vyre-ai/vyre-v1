// The prototype's own click-through checks for next-data, run headless on the sample provider: tables, a table, editing in place, the Source of a value, the places files live.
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

test("tables: one row for each table, where it lives, rows and state; a press opens it", async () => {
  for (const theme of ["light", "dark"] as const) {
    const h = await open({ view: "tables", theme });
    await h.ready();
    assert.equal(await count(h, ".dt-lr"), 8);
    const first = await text(h, ".dt-lr");
    assert.ok(first.includes("Leads") && first.includes("318"));
    assert.ok((await text(h, ".v2")).includes("HubSpot is not answering"));
    await h.page.locator('.dt-lr[data-k="customers"]').click();
    assert.deepEqual((await h.log()).at(-1)?.v, { kind: "data", id: "customers" });
    assert.equal(await h.page.evaluate(() => document.querySelector(".v2")!.classList.contains("dark")), theme === "dark");
    ok(h);
    await h.close();
  }
});

test("a table leads back to the Company folder in Files, by that name", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  assert.equal((await text(h, ".dt-back")).trim(), "Company");
  assert.equal(await h.page.locator(".dt-back").getAttribute("aria-label"), "Company");
  await h.page.locator(".dt-back").click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "files", id: "company" });
  ok(h);
  await h.close();
});

test("a table: 40 rows, sorts on a press, Show more adds 40, find narrows", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  assert.equal(await count(h, ".tb-tr[data-id]"), 40);
  assert.ok((await text(h, ".dt-cnt")).startsWith("40 of 214 customers"));
  const nameHead = h.page.locator(".tb-hc", { has: h.page.locator(".tb-th", { hasText: "Customer" }) });
  await nameHead.locator(".tb-th").click();
  assert.equal(await nameHead.getAttribute("aria-sort"), "ascending");
  await h.page.locator('.dt-more button').click();
  assert.equal(await count(h, ".tb-tr[data-id]"), 80);
  await h.page.locator("input[data-a=find]").fill("tidewater");
  await h.page.waitForSelector(".tb-tr[data-id]");
  const n = await count(h, ".tb-tr[data-id]");
  assert.ok(n > 0 && n < 20);
  ok(h);
  await h.close();
});

test("a sentence in Find becomes a filter with pressable words, and x clears it", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.locator("input[data-a=find]").fill("Plan is Team");
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector(".dt-sent");
  assert.ok((await text(h, ".dt-sent")).includes("Team"));
  assert.ok((await text(h, ".dt-cnt")).includes("of 214 customers"));
  await h.page.locator("input[data-a=find]").blur();
  await h.page.locator(".dt-x").click();
  assert.equal(await count(h, ".dt-sent"), 0);
  ok(h);
  await h.close();
});

test("deals say plainly that HubSpot is not answering, and Try again answers", async () => {
  const h = await open({ view: "table", id: "deals" });
  await h.ready();
  assert.ok((await text(h, ".dt-warn")).includes("HubSpot is not answering. Showing Vyre’s copy."));
  await h.page.locator(".dt-wb").click();
  assert.ok((await text(h, ".dt-warn")).includes("Tried just now"));
  ok(h);
  await h.close();
});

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

test("columns follow the visible width: Leads drops Email and City under 960, and keeps Clinic, Stage and Notes under 560", async () => {
  const h = await open({ view: "table", id: "leads", size: { width: 1200, height: 800 } });
  await h.ready();
  const heads = async (): Promise<string[]> => h.page.locator(".tb-tt").allInnerTexts().then((a) => a.map((x) => x.trim()));
  assert.ok((await heads()).some((x) => x.startsWith("Email")));
  await h.page.setViewportSize({ width: 800, height: 800 });
  await h.page.waitForFunction(() => ![...document.querySelectorAll('.tb-tt')].some((e) => (e.textContent ?? '').startsWith('Email')));
  assert.ok(!(await heads()).some((x) => x.startsWith("Email") || x.startsWith("City")));
  await h.page.setViewportSize({ width: 480, height: 800 });
  await h.page.waitForFunction(() => ![...document.querySelectorAll('.tb-tt')].some((e) => (e.textContent ?? '').startsWith('Seats')));
  const names = (await heads()).map((x) => x.replace(/\s.*/, ""));
  assert.deepEqual(names, ["Clinic", "Stage", "Notes"]);
  ok(h);
  await h.close();
});

test("values from outside are text: markup in a cell is shown, never run", async () => {
  const h = await open({ view: "table", id: "leads" });
  await h.ready();
  await h.page.evaluate(() => {
    type Prov = { get: (q: string, i?: unknown) => Promise<unknown> };
    const w = window as unknown as { __v2: { provider: Prov; surface: { update(c: object): void } } };
    const p = w.__v2.provider;
    const get = p.get.bind(p);
    p.get = async (q, i) => {
      const v = (await get(q, i)) as { rows?: Array<Record<string, unknown>> } | null;
      if (q === "data.table.rows" && v?.rows) v.rows.forEach((r) => { r["name"] = '<img src=x onerror="window.__pwn=1">'; });
      return v;
    };
    w.__v2.surface.update({ id: "deals" }); // a table not read yet is read through the patched provider
  });
  await h.page.waitForFunction(() => document.querySelector(".v2")!.textContent!.includes("<img src=x"));
  assert.equal(await h.page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
  assert.equal(await h.page.locator(".v2 img").count(), 0);
  ok(h);
  await h.close();
});

test("mounts: five places with state, Open goes to Files, a place says what changed and Bring it back is undoable", async () => {
  const h = await open({ view: "mounts" });
  await h.ready();
  assert.equal(await count(h, ".dt-mr"), 5);
  await h.page.locator('[data-a="mopen"]').first().click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "tool", id: "files" });
  const line = await text(h, '[data-a="chg"]');
  assert.ok(line.includes("14 changes this week, 9 by Mira"));
  await h.page.locator('[data-a="chg"]').first().click();
  assert.equal(await count(h, ".dt-cr"), 5);
  await h.page.locator('[data-a="cback"]').first().click();
  assert.ok((await text(h, ".dt-bk")).includes("Brought back."));
  assert.equal((await h.acts()).at(-1)?.a, "data.restore");
  await h.page.locator('[data-a="cundo"]').click();
  assert.equal(await count(h, ".dt-bk"), 0);
  ok(h);
  await h.close();
});

test("Do not contact: a person opens to the reason, and Ask to remove sends one ask; the held-back sends open", async () => {
  const h = await open({ view: "table", id: "dnc", start: ["held"] });
  await h.ready();
  assert.ok((await text(h, ".dt-lead")).includes("412 people are never contacted"));
  assert.ok((await text(h, ".dt-held")).includes("Version 3 to Ana Ruiz"));
  await h.page.locator('[data-a="hgoal"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "goal", id: "calls" });
  await h.page.locator(".tb-tr[data-id] .tb-dx").first().click();
  await h.page.locator('[data-a="dask"]').click();
  const a = (await h.log()).filter((x) => x.kind === "action").at(-1)?.v;
  assert.equal(a?.["type"], "ask");
  assert.equal(a?.["kind"], "dnc-remove");
  ok(h);
  await h.close();
});

test("a fresh mount starts clean, and unmount leaves nothing behind", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.locator("input[data-a=find]").fill("tidewater");
  await h.remount();
  await h.ready();
  assert.equal(await h.page.locator("input[data-a=find]").inputValue(), "");
  await h.page.evaluate(() => (window as unknown as { __surface: { unmount(): void } }).__surface.unmount());
  assert.equal(await h.page.evaluate(() => document.querySelector(".v2")!.childElementCount), 0);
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

test("an address that names only the list opens that list, not the page of all tables", async () => {
  const h = await open({ id: "customers" });
  await h.ready();
  assert.equal(await count(h, ".dt-back"), 1);
  assert.equal(await count(h, ".dt-lr"), 0);
  ok(h);
  await h.close();
});

test("a list's row has an arrow that opens its own page, by list and row", async () => {
  const h = await open({ view: "table", id: "customers" });
  await h.ready();
  await h.page.waitForSelector(".tb-tr[data-id]");
  await h.page.locator(".tb-tr[data-id]").first().hover();
  await h.page.locator(".tb-tr[data-id] .tb-open").first().click();
  const v = (await h.log()).at(-1)?.v as { kind: string; id: string };
  assert.equal(v.kind, "data");
  assert.match(v.id, /^customers~./);
  ok(h);
  await h.close();
});

test("a row page: history in order, facts with their source, what is next, who keeps it; writing names the keeper", async () => {
  for (const theme of ["light", "dark"] as const) {
    const h = await open({ view: "row", id: "leads~northgate", theme });
    await h.ready();
    await h.page.waitForSelector(".rw-ev");
    assert.equal(await count(h, ".rw-ev"), 4);
    assert.ok((await text(h, ".rw-ev")).includes("added this"));
    const side = await text(h, ".rw-side");
    for (const want of ["Send the yearly price", "From a form", "Written by Mira", "Mira"]) assert.ok(side.includes(want), want);
    assert.ok((await h.page.locator(".rw-note").isVisible()) && (await text(h, ".rw-note")).includes("Mira is answering"));
    // the agent's face is drawn in its own colours, not as a black blob
    assert.notEqual(await h.page.locator(".rw-pic .b").first().evaluate((n) => getComputedStyle(n).fill), "rgb(0, 0, 0)");
    await h.page.locator(".dt-back").click();
    assert.deepEqual((await h.log()).at(-1)?.v, { kind: "data", id: "leads" });
    ok(h);
    await h.close();
  }
});
