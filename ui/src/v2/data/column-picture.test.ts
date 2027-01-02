// The column header on a company's table: one count, the add button inside the row lines, the menu arrow level with the name, and the whole menu reachable in a short window.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, type Harness } from "../library/test-compat.ts";
import { FIELDS, openReal, RECORDS } from "./tests/real-open.ts";
import { fdate } from "./format.ts";
import { maps } from "./live.ts";

let h: Harness;
after(async () => { await h?.close(); await closeBrowser(); });

test("the column header holds together in a short window", async () => {
  h = await openReal(FIELDS.slice(0, 2).concat(FIELDS[7]!), RECORDS);
  await h.page.setViewportSize({ width: 1280, height: 420 });
  const col = h.page.locator(".tb-hc").filter({ hasText: "Status" });
  await col.hover();
  await col.locator(".tb-hm").click();
  await h.page.locator(".tb-menu").waitFor();
  const m = (await h.page.evaluate(`(() => {
    const r = (e) => e.getBoundingClientRect();
    const head = r(document.querySelector(".tb-head")), plus = r(document.querySelector(".dt-nc2"));
    const hc = [...document.querySelectorAll(".tb-hc")].find((e) => e.textContent.includes("Status"));
    const name = r(hc.querySelector(".tb-tt")), hm = hc.querySelector(".tb-hm"), b = r(hm), s = getComputedStyle(hm, "::before");
    const menu = document.querySelector(".tb-menu"), mr = r(menu), last = menu.querySelector(".tb-mi:last-of-type");
    last.focus();
    const lr = r(last);
    return { headRight: head.right, plusRight: plus.right, nameMid: name.top + name.height / 2, arrowMid: b.top + b.height / 2 + new DOMMatrix(s.transform).m42 + 2,
      counts: [...document.querySelectorAll(".tb-foot, .dt-cnt")].filter((e) => r(e).width > 2 && r(e).height > 2).map((e) => e.textContent),
      menuTop: mr.top, menuBottom: mr.bottom, lastBottom: lr.bottom, tall: innerHeight };
  })()`)) as { headRight: number; plusRight: number; nameMid: number; arrowMid: number; counts: string[]; menuTop: number; menuBottom: number; lastBottom: number; tall: number };
  await h.page.screenshot({ path: "/tmp/zz-fixer-col.png" });
  console.log(JSON.stringify(m));
  assert.equal(m.counts.length, 1, "one count");
  assert.ok(m.plusRight <= m.headRight + 0.5, "the add button is inside the row lines");
  assert.ok(Math.abs(m.arrowMid - m.nameMid) <= 1.5, "the arrow is level with the name");
  assert.ok(m.menuTop >= 0 && m.menuBottom <= m.tall && m.lastBottom <= m.menuBottom + 0.5, "the whole menu can be reached");
});

test("in the app the panel that scrolls cuts the window off: the menu stays inside the panel", async () => {
  await h.close();
  h = await openReal(FIELDS.slice(0, 2).concat(FIELDS[7]!), RECORDS);
  await h.page.setViewportSize({ width: 1280, height: 420 });
  // as on the screen: a panel lower than the window, starting under the top bar, that scrolls
  await h.page.evaluate(`Object.assign(document.querySelector(".v2-data").style, { height: "216px", marginTop: "106px" })`);
  const col = h.page.locator(".tb-hc").filter({ hasText: "Status" });
  await col.hover();
  await col.locator(".tb-hm").click();
  await h.page.locator(".tb-menu").waitFor();
  const m = (await h.page.evaluate(`(() => {
    const p = document.querySelector(".v2-data").getBoundingClientRect(), menu = document.querySelector(".tb-menu"), r = menu.getBoundingClientRect();
    const items = [...menu.querySelectorAll(".tb-mi")], seen = (e) => { e.focus(); const b = e.getBoundingClientRect(); return document.elementFromPoint(b.left + 5, b.top + b.height / 2) === e; };
    return { top: r.top, bottom: r.bottom, from: p.top, to: p.bottom, first: seen(items[0]), last: seen(items[items.length - 1]) };
  })()`)) as { top: number; bottom: number; from: number; to: number; first: boolean; last: boolean };
  assert.ok(m.top >= m.from && m.bottom <= m.to && m.first && m.last, "the whole menu is inside the panel " + JSON.stringify(m));
});

test("a date column shows nothing in a row with no date yet", () => {
  assert.equal(fdate(""), "");
  assert.equal(fdate("undefined"), "");
  assert.equal(fdate("next spring"), "next spring");
  assert.equal(fdate("2027-03-03", "2027"), "3 Mar");
});

test("removing a column says how many values will go, as the server counted them", () => {
  // the server names the count affectedRows (modules/schema/handlers/apply.ts)
  const diff = { previewToken: "pv", items: [{ itemKey: "k1", destructive: true, affectedRows: 2 }], problems: [] };
  assert.equal((maps.act!["data.column-check"]!.out!(diff, {}) as { rows: number }).rows, 2);
});

test("a hidden column can be shown again without loading the page again", async () => {
  await h?.close();
  h = await openReal(FIELDS.slice(0, 3), RECORDS);
  const heads = async (): Promise<string> => (await h.page.locator(".tb-hc").allInnerTexts()).join(" ");
  const col = h.page.locator(".tb-hc").filter({ hasText: "Seats" });
  await col.hover();
  await col.locator(".tb-hm").click();
  await h.page.locator(".tb-menu").getByText("Hide this column").click();
  assert.doesNotMatch(await heads(), /Seats/);
  await h.page.locator(".dt-fxs", { hasText: "Seats is hidden." }).waitFor({ timeout: 3000 });
  await h.page.screenshot({ path: "/tmp/zz-fixer-hidden.png" });
  await h.page.locator("[data-a=colshow]").click();
  await h.page.locator(".tb-hc").filter({ hasText: "Seats" }).waitFor({ timeout: 3000 });
  assert.equal(await h.page.getByText("is hidden.").count(), 0);
});

test("one value goes to Trash, not one value go", async () => {
  await h?.close();
  h = await openReal(FIELDS.slice(0, 3), RECORDS);
  await h.page.evaluate(`window.__v2.provider.act = () => Promise.resolve({ previewToken: "t", confirm: ["i0"], rows: 1, why: "" })`);
  await h.page.locator(".tb-hm[data-c=\"1\"]").click();
  await h.page.locator(".tb-mi[data-k=\"colgone\"]").click();
  await h.page.waitForSelector("[data-a=\"colok\"]");
  assert.match(await h.page.locator(".dt-fxs").innerText(), /1 value goes to Trash/);
});
