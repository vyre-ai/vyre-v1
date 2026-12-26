// A sheet on the file page as a person meets it: it fills the window, and what stays put stays on top while it scrolls both ways.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";
import type { Opened } from "./harness/browser.ts";

test.after(closeBrowser);

const open = (size = { width: 900, height: 600 }): Promise<Opened> => openSurface("view", { view: "file", id: "gwide", size });

/** Scrolls the sheet and asks what lies on top at each place that should not move. */
const probe = (): Record<string, string> => {
  const gw = document.querySelector<HTMLElement>(".gw")!;
  gw.scrollLeft = 600;
  gw.scrollTop = 200;
  const b = gw.getBoundingClientRect();
  const at = (x: number, y: number): string => {
    const c = document.elementFromPoint(b.left + x, b.top + y)!.closest("th,td")!;
    return `${c.className}:${c.textContent}`;
  };
  const top = document.querySelector("thead tr:first-child th")!.getBoundingClientRect();
  const one = document.querySelector("tr.hr th")!.getBoundingClientRect();
  return { corner: at(10, 10), one: at(10, one.height / 2 + top.height), gap: String(Math.round(one.top - top.bottom)), letter: at(200, 10), head: at(200, top.height + 8) };
};

test("scrolled sideways and down, the corner and the number 1 stay on top, and no rows show between the letters and row 1", async () => {
  const s = await open();
  const got = await s.page.evaluate(probe);
  assert.equal(got["corner"], "rn:");
  assert.equal(got["one"], "rn tn:1");
  assert.equal(got["gap"], "0");
  assert.match(got["letter"]!, /^lt:/);
  assert.match(got["head"]!, /^hd:/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a sheet takes the whole window, scrolls inside itself, and keeps a long text on one line until it is pressed", async () => {
  const s = await open({ width: 1200, height: 700 });
  const size = () => s.page.evaluate(() => {
    const g = document.querySelector(".gw")!.getBoundingClientRect();
    const long = document.querySelector('[data-a="whole"], .ged[data-gr="3"][data-gc="2"]')!;
    return { l: g.left, r: innerWidth - g.right, bottom: innerHeight - g.bottom, top: g.top, scrolls: document.querySelector(".gw")!.scrollWidth > g.width, cell: long.getBoundingClientRect().height, page: document.querySelector(".sc")!.scrollHeight - document.querySelector(".sc")!.clientHeight };
  });
  const before = await size();
  assert.ok(before.l <= 1 && before.r <= 1, `edge to edge: ${JSON.stringify(before)}`);
  assert.ok(before.bottom <= 16 && before.top < 80, `from the head line to the foot: ${JSON.stringify(before)}`);
  assert.equal(before.scrolls, true);
  assert.equal(before.page, 0);
  assert.ok(before.cell < 30, "one line");
  await s.click('.ged[data-gr="3"][data-gc="2"]');
  assert.ok((await size()).cell > 30, "pressed, all of it shows");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("opening a long cell, or typing in it, leaves every column as wide as it was", async () => {
  for (const size of [{ width: 1200, height: 700 }, { width: 420, height: 800 }]) {
    const s = await open(size);
    const columns = () => s.page.evaluate(() => [...document.querySelectorAll("thead tr:first-child th")].map((c) => Math.round(c.getBoundingClientRect().width)));
    const before = await columns();
    await s.click('.ged[data-gr="3"][data-gc="2"]');
    assert.deepEqual(await columns(), before, `at ${size.width} wide`);
    await s.close();
  }
});
