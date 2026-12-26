// The Compute Manager in a real browser on its sample.
import test from "node:test";
// @reads /ui/src/v2/computers/index.ts
// @reads /ui/src/v2/computers/chart.ts
// @reads /ui/src/v2/computers/sample.ts
// @reads /ui/src/v2/computers/live.ts
// @reads /ui/src/v2/computers/computers.css
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { ends, path } from "./chart.ts";
import { maps } from "./live.ts";

test.after(closeBrowser);
const open = (o: Parameters<typeof openSurface>[1] = {}) => openSurface("computers", o);
const top = (s: Awaited<ReturnType<typeof open>>) => s.page.evaluate(() => [".cm-pcs", ".cm-bar", ".cm-panel"].map((q) => Math.round(document.querySelector(q)!.getBoundingClientRect().top)));

test("every computer is drawn, with who is working where, and pressing one narrows the list to it", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  assert.equal(await s.count(".cm-pc"), 3);
  const seat = await s.page.evaluate(() => {
    const crew = document.querySelector(".cm-crew")!;
    return { crew: crew.getBoundingClientRect().top, computer: crew.parentElement!.querySelector(":scope > svg")!.getBoundingClientRect().top };
  });
  assert.ok(seat.crew < seat.computer, "the agents sit on top of their computer");
  assert.match(await s.text(".cm-jobs"), /Writing to new leads\s*Office server\s*12 min/);
  assert.match(await s.text(".cm-say"), /Mika's laptop is not connected\./);
  assert.doesNotMatch(await s.text(".cm-jobs"), /3 h/, "a website shows no running time");
  await s.click('.cm-pc[data-pc="device:dev_mac"]');
  assert.equal(await s.count(".cm-job"), 1);
  assert.match(await s.text(".cm-jobs"), /Booking page/);
  await s.click('.cm-pc[data-pc="device:dev_mac"]');
  assert.equal(await s.count(".cm-job"), 3);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("switching the time moves nothing above the panel, and a period draws one line per computer its viewer may see", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  const before = await top(s);
  for (const range of ["24h", "7d", "30d"]) {
    await s.click(`[data-when="${range}"]`);
    await s.waitFor(".cm-line");
    assert.equal(await s.count(".cm-line"), 2);
    assert.deepEqual(await top(s), before);
  }
  assert.match(await s.text(".cm-panel"), /Only the owner sees how busy Mika's laptop is\./);
  await s.press(".cm-plot", "End");
  assert.match(await s.text(".cm-card"), /Office server\s*\d+% busy/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a Space that can answer nothing says it could not load, and never that all is good", async () => {
  const s = await open({ data: "nomaps" });
  await s.waitFor(".cm-again");
  assert.doesNotMatch(await s.text(), /All good/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a moment with no report breaks the line instead of drawing it at nothing", () => {
  assert.equal(path([{ t: 0, cpuPct: 0 }, { t: 1 }, { t: 2, cpuPct: 100 }]), "M0.5 200.0h0M2.5 28.0h0");
});

test("one slow computer does not hide the others: they are all drawn, and the slow one is said to be coming", async () => {
  const s = await open({ view: "slow" });
  await s.waitFor(".cm-job");
  assert.equal(await s.count(".cm-pc"), 3);
  assert.match(await s.text(".cm-jobs"), /Booking page/);
  assert.match(await s.text(".cm-jobs"), /Looking at what runs on Office server\./);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("under Now, a computer only its owner may see is not shown as idle", async () => {
  const s = await open({ view: "colleague" });
  await s.waitFor(".cm-job");
  assert.match(await s.text(".cm-panel"), /Only the owner sees how busy Mika's laptop is\./);
  await s.click('.cm-pc[data-pc="device:dev_mika"]');
  assert.doesNotMatch(await s.text(".cm-panel"), /Nothing is running/);
  assert.match(await s.text(".cm-panel"), /Only the owner sees/);
  await s.close();
});

test("with many computers every name stays inside the chart, and a row of the card stays on one line", async () => {
  const s = await open({ view: "many", size: { width: 1440, height: 900 } });
  await s.waitFor(".cm-job");
  await s.click('[data-when="24h"]');
  await s.waitFor(".cm-line");
  await s.press(".cm-plot", "End");
  const seen = await s.page.evaluate(() => {
    const chart = document.querySelector(".cm-chart")!.getBoundingClientRect();
    const boxes = Array.from(document.querySelectorAll(".cm-names span")).map((x) => x.getBoundingClientRect());
    return {
      names: boxes.length,
      outside: boxes.filter((b) => b.bottom > chart.bottom + 1 || b.top < chart.top - 10).length,
      overlapping: boxes.filter((a, i) => boxes.some((b, k) => k > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length,
      tall: Array.from(document.querySelectorAll(".cm-card span")).filter((x) => x.getBoundingClientRect().height > 26).length,
      card: document.querySelector(".cm-card")!.textContent ?? "",
    };
  });
  assert.equal(seen.names, 16);
  assert.deepEqual([seen.outside, seen.overlapping, seen.tall], [0, 0, 0]);
  assert.match(seen.card, /and 4 more/);
  await s.close();
});

test("a person with no computer here is told that, not that nothing reports", async () => {
  const s = await open({ view: "none" });
  await s.waitFor(".cm-empty");
  await s.page.waitForFunction(() => !/Looking/.test(document.querySelector(".cm-panel")!.textContent ?? ""));
  assert.equal(await s.text(".cm-panel"), "You have no computers here.");
  await s.close();
});

test("the names at the ends of idle lines are pushed apart without leaving the chart", () => {
  const lines = Array.from({ length: 12 }, (_, i) => ({ machine: {} as never, name: String(i), points: [{ t: 0, cpuPct: 0 }] }));
  const tops = ends(lines).sort((a, b) => a - b);
  assert.ok(tops[0]! >= 0 && tops[11]! <= 100);
  assert.ok(tops.every((t, i) => !i || t - tops[i - 1]! >= 7.9));
});

test("the page asks for a computer without the health check, which is slow and which it does not show", () => {
  assert.deepEqual(maps.get!["compute.one"]!.input!({ machineId: "space" }), { machineId: "space", doctor: false });
});

test("a computer that never answers is said to be unreadable after a minute, and is asked again", async () => {
  const s = await open({ view: "slow" });
  await s.waitFor(".cm-job");
  const asked = async () => (await s.calls()).filter((c) => c.name === "compute.one" && (c.input as { machineId: string }).machineId === "space").length;
  await s.advance(30_000);
  assert.equal(await asked(), 1, "one still being asked is not asked again");
  await s.advance(31_000);
  await s.waitFor(".cm-note:has-text(\"Could not read what runs on Office server.\")");
  await s.advance(30_000);
  assert.equal(await asked(), 2);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
