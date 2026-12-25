// Changing the Dashboard: suggestions, drags, saves that are slow or fail, and saying only what was done.
import test from "node:test";
// @reads /ui/src/v2/dashboard/index.ts
// @reads /ui/src/v2/dashboard/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);
const node = (name: string): string => `.db-nd[data-v="${name}"]`;
const open = async (now = "2026-12-22T03:00:00Z"): Promise<Opened> => {
  const s = await openSurface("dashboard", { now });
  await s.waitFor(`${node("booked calls")} >> text=3`);
  return s;
};
const run = <T>(s: Opened, code: string): Promise<T> => s.page.evaluate<T>(code);
const acts = async (s: Opened) => (await s.calls()).filter((c) => c.kind === "act");
const saved = async (s: Opened): Promise<{ name: string; x: number }[]> =>
  run(s, "window.__v2.provider.get('dashboard.page', {}).then((a) => a.page.items)");
/** Hold the named action until released, or make its first call fail. */
const meddle = (s: Opened, name: string, how: "hold" | "fail-first"): Promise<void> =>
  run(s, `(() => {
    const p = window.__v2.provider, act = p.act.bind(p);
    let left = 1;
    const gate = new Promise((r) => { window.__release = r; });
    p.act = async (n, i) => {
      if (n === ${JSON.stringify(name)} && left-- > 0) {
        await gate;
        if (${how === "fail-first"}) throw { sentence: "The connection dropped." };
      }
      return act(n, i);
    };
  })()`);

test("a new number somebody suggests shows on an arranged page, and stays there once accepted", async () => {
  const s = await open();
  await s.waitFor(`${node("referrals")}.sug`);
  await s.click(node("referrals"));
  await s.click('.db-cap [data-a="accept"]');
  await s.waitFor(`${node("referrals")}:not(.sug)`);
  await s.waitFor(".db-cap >> text=Show everyone to put it on their page");
  assert.ok((await saved(s)).some((i) => i.name === "referrals"));
  await s.close();
});

test("a change suggested to a number that counts is shown, with the answer to give", async () => {
  const s = await open();
  await s.waitFor(`${node("replies")}.sug`);
  assert.match(await s.text(node("replies")), /\d/);
  await s.click(node("replies"));
  assert.match(await s.text(".db-cap"), /Mail agent suggests: An email a lead wrote back, automatic ones left out\./);
  assert.equal(await s.count('.db-cap [data-a="accept"]'), 1);
  await s.close();
});

test("an update during a drag leaves the number where the finger is", async () => {
  const s = await open();
  const at = await run<{ x: number; y: number; w: number }>(s, `(() => { const n = document.querySelector('.db-nd[data-v="customers"]').getBoundingClientRect(); return { x: n.x + n.width / 2, y: n.y + n.height / 2, w: document.querySelector('.db-map').getBoundingClientRect().width }; })()`);
  const mouse = (s.page as unknown as { mouse: { move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> } }).mouse;
  await mouse.move(at.x, at.y);
  await mouse.down();
  await run(s, "window.__v2.surface.update({})");
  await mouse.move(at.x - at.w * 0.2, at.y);
  await mouse.up();
  await s.waitFor(".db-cap >> text=Moved customers.");
  const x = (await saved(s)).find((i) => i.name === "customers")!.x;
  assert.ok(Math.abs(x - 48) <= 3, `saved at ${x}`);
  await s.close();
});

test("show everyone waits for the change still on its way", async () => {
  const s = await open();
  await meddle(s, "dashboard.save", "hold");
  await s.say("remove ads");
  await s.click('.db-cap [data-a="publish"]');
  await run(s, "window.__release()");
  await s.waitFor(".db-cap >> text=Everyone sees the page like this now.");
  assert.deepEqual((await acts(s)).map((c) => c.name), ["dashboard.save", "dashboard.publish"]);
  await s.close();
});

test("when one of two quick changes fails to save, the screen shows what was saved", async () => {
  const s = await open();
  await meddle(s, "dashboard.save", "fail-first");
  await s.say("remove ads");
  await s.say("remove leads");
  await run(s, "window.__release()");
  await s.waitFor(node("customers"));
  const names = (await saved(s)).map((i) => i.name);
  assert.equal(await s.count(node("ads")), names.includes("ads") ? 1 : 0);
  assert.equal(await s.count(node("leads")), names.includes("leads") ? 1 : 0);
  await s.close();
});

test("a change that does not get there is taken back and said", async () => {
  const s = await open();
  await meddle(s, "dashboard.save", "fail-first");
  await s.say("remove ads");
  await run(s, "window.__release()");
  await s.waitFor(node("ads"));
  await s.waitFor(".db-cap >> text=The connection dropped.");
  await s.close();
});

test("it never says it did what it did not do", async () => {
  const s = await open();
  await s.say("remove ads");
  for (const [sentence, answer] of [
    ["remove ads", "Ads is not on the page."],
    ["make ads bigger", "Ads is not on the page."],
    ["join ads to leads", "Ads is not on the page."],
    ["connect leads to leads", "A number cannot be joined to itself."],
    ["disconnect leads and customers", "Leads and customers are not joined."],
  ] as const) {
    await s.say(sentence);
    await s.waitFor(`.db-cap >> text=${answer}`);
  }
  assert.equal((await acts(s)).length, 1);
  await s.close();
});

test("a standing count says today, not a period", async () => {
  const s = await open();
  await s.click(node("customers"));
  assert.match(await s.text(".db-cap"), /Customers: 214 today\./);
  await s.close();
});

test("going back to everyone's page can be undone, and undoing the only change gives up the copy", async () => {
  const s = await open();
  await s.say("remove ads");
  await s.click('.db-cap [data-a="back"]');
  await s.waitFor(node("ads"));
  await s.click('.db-cap [data-a="undo"]');
  await s.waitFor(".db-cap >> text=Undone.");
  assert.equal(await s.count(node("ads")), 0);
  await s.click('.db-cap [data-a="undo"]');
  await s.waitFor(node("ads"));
  assert.equal(await s.count('.db-cap [data-a="publish"]'), 0);
  assert.equal((await acts(s)).at(-1)?.name, "dashboard.discard");
  await s.close();
});

test("a page somebody else shows appears without a reload", async () => {
  const s = await open();
  await run(s, `window.__v2.provider.get('dashboard.page', {}).then((a) => window.__v2.provider.act('dashboard.save', { page: { ...a.page, items: a.page.items.filter((i) => i.name !== 'ads') } }))`);
  await s.page.waitForFunction(() => !document.querySelector('.db-nd[data-v="ads"]'), undefined, { timeout: 4000 });
  await s.close();
});

test("the period menu shows the dates, a year is compared once, and Escape gives the place back", async () => {
  const s = await open();
  await s.click('.db-wh[data-v="period"]');
  assert.match(await s.text('.db-menu [data-v="week"]'), /This week\s*21 to 22 December/);
  await s.press('.db-menu [data-v="week"]', "Escape");
  assert.equal(await run(s, "document.activeElement.dataset.v"), "period");
  await s.say("this year");
  await s.click('.db-wh[data-v="against"]');
  assert.equal(await s.count(".db-menu button"), 1);
  await s.close();
});

test("the date moves on when the day turns", async () => {
  const s = await open("2026-12-22T16:59:30Z");
  assert.match(await s.text(".db-cap"), /1 to 22 December/);
  await s.advance(120_000);
  await s.waitFor(".db-cap >> text=1 to 23 December");
  await s.close();
});

test("when the connection drops, the figures on screen stay", async () => {
  const s = await open();
  await run(s, `(() => { const p = window.__v2.provider; const no = async () => { throw { sentence: "Could not reach Vyre." }; }; p.act = no; p.get = no; })()`);
  await s.say("remove ads");
  await s.waitFor(".db-cap >> text=Could not reach Vyre.");
  assert.match(await s.text(node("customers")), /214/);
  await s.close();
});

test("show everyone after a change that failed to save shows nobody anything, and says so", async () => {
  const s = await open();
  await meddle(s, "dashboard.save", "fail-first");
  await s.say("remove ads");
  await s.click('.db-cap [data-a="publish"]');
  await run(s, "window.__release()");
  await s.waitFor(".db-cap >> text=nothing was shown to everyone");
  assert.ok(!(await acts(s)).some((c) => c.name === "dashboard.publish"));
  assert.equal(await s.count(node("ads")), 1);
  await s.close();
});

test("show everyone is refused out loud even when another change follows the failed one", async () => {
  const s = await open();
  await meddle(s, "dashboard.save", "fail-first");
  await s.say("remove ads");
  await s.click('.db-cap [data-a="publish"]');
  await s.say("remove replies");
  await run(s, "window.__release()");
  await s.waitFor(".db-cap >> text=nothing was shown to everyone");
  assert.ok(!(await acts(s)).some((c) => c.name === "dashboard.publish"));
  await s.close();
});

test("taking the picked number off leaves the others clear", async () => {
  const s = await open();
  await s.click(node("ads"));
  await s.say("remove ads");
  await s.waitFor(".db-cap >> text=Took ads off the page.");
  assert.equal(await s.count(".db-nd.lo"), 0);
  await s.close();
});

test("accepting a new number on a full page says the page is full", async () => {
  const s = await open();
  await run(s, `window.__v2.provider.act("dashboard.save", { page: { links: [], items: Array.from({ length: 60 }, (_, i) => ({ name: "n" + i, x: 50, y: 50, size: 50 })) } })`);
  await s.waitFor(`${node("referrals")}.sug`);
  await run(s, `document.querySelector('.db-nd[data-v="referrals"]').click()`);
  await s.click('.db-cap [data-a="accept"]');
  await s.waitFor(".db-cap >> text=The page holds 60 numbers");
  assert.match(await s.text(".db-cap"), /Everyone now counts referrals this way/);
  await s.close();
});

test("Escape during a drag puts the number back", async () => {
  const s = await open();
  const at = await run<{ x: number; y: number }>(s, `(() => { const n = document.querySelector('.db-nd[data-v="customers"]').getBoundingClientRect(); return { x: n.x + n.width / 2, y: n.y + n.height / 2 }; })()`);
  const page = s.page as unknown as { mouse: { move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> }; keyboard: { press(k: string): Promise<void> } };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 120, at.y);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.deepEqual((await acts(s)).map((c) => c.name), []);
  assert.equal(await s.count(".db-nd.lo"), 0);
  await s.close();
});

test("Undo after a failed Show everyone takes back one change, not all of them", async () => {
  const s = await open();
  await s.say("remove ads");
  await s.waitFor(".db-cap >> text=Took ads off the page.");
  await meddle(s, "dashboard.publish", "fail-first");
  await s.click(`.db-cap [data-a="publish"]`);
  await s.say("remove leads");
  await run(s, "window.__release()");
  await s.waitFor(".db-cap >> text=The connection dropped.");
  await s.click(`.db-cap [data-a="undo"]`);
  await s.waitFor(node("leads"));
  await s.waitFor(".db-cap >> text=Undone.");
  assert.equal(await s.count(node("ads")), 0);
  const names = (await saved(s)).map((i) => i.name);
  assert.ok(names.includes("leads") && !names.includes("ads"), names.join());
  await s.click(`.db-cap [data-a="undo"]`);
  await s.waitFor(node("ads"));
  await s.close();
});

test("publishing names the draft on screen, and one changed elsewhere is read again instead of shown to everyone", async () => {
  const s = await open();
  await s.waitFor(`${node("referrals")}.sug`);
  await s.click(node("referrals"));
  await s.click('.db-cap [data-a="accept"]');
  await s.waitFor('.db-chg [data-a="publish"]');
  // the same person's draft is changed somewhere else, and the press comes before this screen has read it
  await run(s, `(() => {
    const p = window.__v2.provider, get = p.get.bind(p);
    const gate = new Promise((r) => { window.__release = r; });
    p.get = async (n, i) => { if (n === 'dashboard.page') await gate; return get(n, i); };
    return get('dashboard.page', {}).then((a) => p.act('dashboard.save', { page: { ...a.page, items: a.page.items.filter((i) => i.name !== 'ads') } }));
  })()`);
  await s.click('.db-chg [data-a="publish"]');
  await s.waitFor(".db-chg >> text=The page changed since it was last read");
  await run(s, "window.__release()");
  await (s.page as unknown as { waitForSelector(sel: string, o: object): Promise<unknown> }).waitForSelector(node("ads"), { state: "detached" });
  await s.close();
});
