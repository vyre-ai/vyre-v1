// The Compute Manager in a real browser on its sample.
import test from "node:test";
// @reads /ui/src/v2/computers/index.ts
// @reads /ui/src/v2/computers/chart.ts
// @reads /ui/src/v2/computers/sample.ts
// @reads /ui/src/v2/computers/cards.ts
// @reads /ui/src/v2/computers/rows.ts
// @reads /ui/src/v2/computers/queries.ts
// @reads /ui/src/v2/computers/live.ts
// @reads /ui/src/v2/computers/computers.css
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { ends, path } from "./chart.ts";
import { maps } from "./live.ts";

test.after(closeBrowser);
const open = (o: Parameters<typeof openSurface>[1] = {}) => openSurface("computers", o);
const top = (s: Awaited<ReturnType<typeof open>>) => s.page.evaluate(() => [".cm-pcs", ".cm-bar", ".cm-panel"].map((q) => Math.round(document.querySelector(q)!.getBoundingClientRect().top)));

test("each computer is drawn with who works there, Storage has its real numbers, and pressing one narrows the list", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  assert.equal(await s.count(".cm-pc"), 3);
  assert.match(await s.text('.cm-pc[data-pc="space"]'), /2 working here[\s\S]*Office server/);
  assert.equal(await s.count('.cm-pc[data-pc="space"] .v2-faces'), 2);
  assert.match(await s.text('.cm-pc[data-pc="device:dev_mika"]'), /Nothing running here[\s\S]*Mika/);
  assert.match(await s.text('.cm-pc[data-pc="device:dev_mac"]'), /GB free/);
  assert.match(await s.text(".cm-say"), /Studio MacBook has 2% disk left/);
  await s.click('[data-tab="storage"]');
  assert.match(await s.text('.cm-store[data-pc="space"]'), /Office server[\s\S]*62% of 8 cores[\s\S]*9 of 16 GB[\s\S]*94 GB free/);
  assert.match(await s.text('.cm-store[data-pc="device:dev_mika"]'), /Only Mika sees how busy it is\./);
  assert.equal(await s.count('.cm-store[data-pc="device:dev_mac"] .cm-meter.low'), 1);
  assert.equal(await s.count('.cm-store[data-pc="space"] .cm-meter.low'), 0);
  assert.equal(await s.count(".cm-bar button"), 0);
  await s.click('[data-tab="work"]');
  await s.click('.cm-pc[data-pc="device:dev_mac"]');
  assert.equal(await s.count(".cm-job"), 1);
  assert.equal(await s.count(".cm-page"), 1);
  await s.click('.cm-pc[data-pc="device:dev_mac"]');
  assert.equal(await s.count(".cm-job"), 3);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("work running now says what, who, where and how long; shared pages stand apart and automations that are only on are not work", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  const jobs = await s.text(".cm-jobs");
  assert.match(jobs, /Writing to new leads\s*Leads agent\s*Office server\s*12 min/);
  assert.match(jobs, /October invoices\s*Books agent\s*Office server\s*Waits for you/);
  assert.match(jobs, /In a private chat\s*Design agent\s*Studio MacBook\s*3 min/);
  assert.match(await s.text(".cm-pages"), /Booking page\s*Studio MacBook/);
  assert.doesNotMatch(await s.text(".cm-panel"), /Nightly invoices|3 h|Working on a turn|Serving/);
  await s.close();
});

test("one plus after the computers leads to adding one", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  assert.equal(await s.count(".cm-pcs .cm-add"), 1);
  await s.click(".cm-add");
  assert.deepEqual(await s.page.evaluate(() => (window as unknown as { __v2: { events: { open?: unknown }[] } }).__v2.events.flatMap((e) => (e.open ? [e.open] : []))), [{ kind: "settings", view: "add-computer" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a press on work opens its chat and Stop ends that answer; a private chat offers neither", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  assert.equal(await s.count(".cm-job .cm-go"), 2);
  assert.equal(await s.count(".cm-job .cm-stop"), 2);
  await s.click('.cm-go[data-thread="thr_leads"]');
  await s.click('.cm-stop[data-thread="thr_leads"]');
  await s.page.waitForFunction(() => (window as unknown as { __v2: { provider: { calls(): { name: string }[] } } }).__v2.provider.calls().some((c) => c.name === "compute.stop"));
  const sent = (await s.calls()).find((c) => c.name === "compute.stop")!;
  assert.deepEqual(sent.input, { threadId: "thr_leads", agentId: "agent_leads" });
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a Stop the server refuses says why", async () => {
  const s = await open({ view: "refused" });
  await s.waitFor(".cm-job");
  await s.click('.cm-stop[data-thread="thr_leads"]');
  await s.waitFor(".cm-refused");
  assert.match(await s.text(".cm-refused"), /\S/);
  await s.close();
});

test("computers not seen for a week are one closed line that opens", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  assert.match(await s.text(".cm-off"), /Show the computer that is not connected/);
  assert.equal(await s.count('.cm-pc[data-pc="device:dev_old"]'), 0);
  await s.click(".cm-off");
  assert.equal(await s.count('.cm-pc[data-pc="device:dev_old"]'), 1);
  await s.click(".cm-off");
  assert.equal(await s.count('.cm-pc[data-pc="device:dev_old"]'), 0);
  await s.close();
});

test("on a phone nothing runs off the side", async () => {
  const s = await open({ size: { width: 420, height: 900 } });
  await s.waitFor(".cm-job");
  assert.equal(await s.page.evaluate(() => Array.from(document.querySelectorAll(".v2-computers *")).filter((e) => e.getBoundingClientRect().right > 421).length), 0);
  const [tabs, bar] = await s.page.evaluate(() => [".cm-tabs button", ".cm-bar button"].map((q) => Array.from(document.querySelectorAll(q), (e) => e.getBoundingClientRect()).map((r) => [Math.round(r.left), Math.round(r.right)])));
  assert.equal(bar![0]![0], tabs![0]![0], "the times start where Work does");
  assert.equal(bar![1]![0]! - bar![0]![1]!, tabs![1]![0]! - tabs![0]![1]!, "the times sit as close together as Work and Storage");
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
  assert.match(await s.text(".cm-panel"), /Booking page/);
  assert.match(await s.text(".cm-panel"), /Looking at what runs on Office server\./);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a computer that is not connected says so on its card in the closed line, and on top once it is chosen", async () => {
  const s = await open({ view: "away" });
  await s.waitFor(".cm-off");
  assert.equal(await s.count('.cm-pc[data-pc="device:dev_mika"]'), 0);
  assert.equal(await s.text(".cm-say"), "All good.");
  await s.click(".cm-off");
  assert.match(await s.text('.cm-pc[data-pc="device:dev_mika"]'), /Mika's laptop[\s\S]*Not connected\./);
  await s.click('.cm-pc[data-pc="device:dev_mika"]');
  assert.match(await s.text(".cm-say"), /Mika's laptop is not connected\./);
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

test("a computer that is not connected has no card until the line is opened, and is removed with a second press", async () => {
  const s = await open();
  await s.waitFor(".cm-off");
  assert.equal(await s.count(".cm-pc"), 3);
  assert.match(await s.text(".cm-fold"), /Show the computer that is not connected/);
  await s.click(".cm-off");
  await s.click('.cm-pc[data-pc="device:dev_old"]');
  assert.equal(await s.page.evaluate(() => document.querySelector(".cm")!.lastElementChild!.querySelector('[data-k="remove"]') !== null), true);
  await s.click('[data-k="remove"]');
  assert.match(await s.text(".cm-end"), /Old tablet will be signed out/);
  assert.equal((await s.calls()).filter((c) => c.name === "compute.remove").length, 0);
  await s.click(".cm-yes");
  await s.page.waitForFunction(() => (window as unknown as { __v2: { provider: { calls(): { name: string }[] } } }).__v2.provider.calls().some((c) => c.name === "compute.remove"));
  assert.deepEqual((await s.calls()).filter((c) => c.name === "compute.remove").map((c) => (c as { input?: unknown }).input), [{ deviceId: "dev_old" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("pressing a computer offers Rename, typing is kept while reports arrive, and the saved name is on its card", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  assert.equal(await s.count('[data-k="rename"]'), 0);
  await s.click('.cm-pc[data-pc="device:dev_mika"]');
  assert.equal(await s.count('[data-k="rename"]'), 0);
  await s.click('.cm-pc[data-pc="device:dev_mika"]');
  await s.click('.cm-pc[data-pc="space"]');
  await s.click('[data-k="rename"]');
  await s.page.fill(".cm-form input", "Back office");
  await s.click('[data-tab="storage"]');
  assert.equal(await s.page.evaluate(() => document.querySelector<HTMLInputElement>(".cm-form input")?.value), "Back office");
  await s.click(".cm-save");
  await s.page.waitForFunction(() => document.querySelector(".cm-form") === null);
  assert.match(await s.text('.cm-pc[data-pc="space"]'), /Back office/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the chosen computer can be told to take no new work, and how many answers it does at once", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  await s.click('.cm-pc[data-pc="space"]');
  await s.click('[data-k="more"]');
  await s.page.waitForFunction(() => document.querySelector(".cm-once b")?.textContent === "5");
  await s.click('[data-k="drain"]');
  await s.page.waitForFunction(() => document.querySelector('[data-k="drain"]')?.textContent === "Take new work again");
  assert.match(await s.text(".cm-name"), /takes no new work/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a computer that is not connected has no button that would do nothing, and is not counted again under itself", async () => {
  const s = await open();
  await s.waitFor(".cm-off");
  await s.click(".cm-off");
  await s.click('.cm-pc[data-pc="device:dev_old"]');
  await s.waitFor('[data-k="rename"]');
  assert.equal(await s.count('[data-k="drain"]'), 0);
  assert.equal(await s.count(".cm-off"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the People tab says whose computers there are and which are connected", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  await s.click('[data-tab="people"]');
  assert.match(await s.text('.cm-person[data-pc="device:dev_mika"]'), /Mika.*Mika's laptop.*Connected/s);
  assert.match(await s.text('.cm-person[data-pc="device:dev_mac"]'), /You.*Studio MacBook/s);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a period is also said in words, the hardest worked first, and can be downloaded", async () => {
  const s = await open();
  await s.waitFor(".cm-job");
  await s.click('[data-when="24h"]');
  assert.match(await s.text(".cm-used"), /Usually \d+%.*Busiest \d+% at .*(Never over|Over) 80%/s);
  assert.match(await s.text('.cm-use [data-k="csv"]'), /Download/);
  assert.match(await s.text(".cm-use"), /Used by Leads agent, .*Books agent, /);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the internet address is set in a hidden box, is read back without its login, can be tested and turned off", async () => {
  const s = await open();
  await s.waitFor('[data-pc="space"]');
  const hidden = () => s.page.evaluate(() => document.querySelector<HTMLElement>(".cm-net")!.hidden);
  // it is the Space's server's setting: not on the page of all computers, not under a person's computer
  assert.equal(await hidden(), true);
  await s.click('[data-pc="device:dev_mac"]');
  assert.equal(await hidden(), true);
  await s.click('[data-pc="space"]');
  assert.equal(await hidden(), false);
  await s.waitFor('[data-k="net-edit"]');
  await s.click('[data-k="net-edit"]');
  assert.equal(await s.page.evaluate(() => document.querySelector<HTMLInputElement>(".cm-net input")?.type), "password");
  await s.page.fill(".cm-net input", "http://mika:hunter2@proxy.example.com:8000");
  await s.click(".cm-net-save");
  await s.waitFor('[data-k="net-test"]');
  assert.match(await s.text(".cm-net"), /through http:\/\/proxy\.example\.com:8000\. Its login is saved/);
  assert.doesNotMatch(await s.page.evaluate(() => document.documentElement.outerHTML), /hunter2/);
  await s.click('[data-k="net-test"]');
  await s.page.waitForFunction(() => /Websites see/.test(document.querySelector(".cm-net")!.textContent ?? ""));
  await s.click('[data-k="net-off"]');
  await s.waitFor('[data-k="net-edit"]');
  assert.deepEqual(s.errors(), []);
  await s.close();
});
