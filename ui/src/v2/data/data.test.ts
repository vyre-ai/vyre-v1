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

test("Do not contact: a person opens to the reason, and Ask to remove asks the agent once; the held-back sends open", async () => {
  const h = await open({ view: "table", id: "dnc", start: ["held"] });
  await h.ready();
  assert.ok((await text(h, ".dt-lead")).includes("412 people are never contacted"));
  assert.ok((await text(h, ".dt-held")).includes("Version 3 to Ana Ruiz"));
  await h.page.locator('[data-a="hgoal"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "goal", id: "calls" });
  await h.page.locator(".tb-tr[data-id] .tb-dx").first().click();
  await h.page.locator('[data-a="dask"]').click();
  const a = (await h.log()).filter((x) => x.kind === "action").at(-1)?.v;
  // it goes to the person's own agent, with the row and not the row's text
  assert.equal(a?.["type"], "asked");
  assert.match(String(a?.["text"]), /^Ask for this person to be taken off the list\.\n\nTable: .+ \(dnc\)\. 1 row: \S+$/);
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
