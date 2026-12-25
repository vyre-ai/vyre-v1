// The Automations list as a person meets it, on its sample set in a real browser.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
const boot = async (width = 1280, theme: "light" | "dark" = "light") => {
  const s = await openSurface("autos", { view: "", theme, now: "2026-12-17T09:00:00Z", size: { width, height: 900 } });
  await s.waitFor(".rw");
  return s;
};
type Opened = { open?: { kind: string; id?: string; title?: string } };

test("the top says how many run by themselves and that one stopped", async () => {
  const s = await boot();
  assert.equal(await s.page.locator("h1").innerText(), "7 things happen by themselves.");
  assert.equal(await s.page.locator(".sub").first().innerText(), "1 stopped on the last run.");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("each row is one sentence with when, whether it uses AI, and sits with its keeper", async () => {
  const s = await boot();
  const mira = s.page.locator(".kr", { has: s.page.locator('.kf[data-id="mira"]') });
  assert.equal(await mira.locator(".rw").count(), 4);
  assert.match(await mira.locator('.rw[data-id="a2"]').innerText(), /Ask the AI and draft an email[\s\S]*When an email arrives\. Uses AI/);
  assert.match(await mira.locator('.rw[data-id="a1"]').innerText(), /No AI, costs nothing\./);
  assert.equal(await mira.locator('.rw[data-id="a1"] .tk i').count(), 1);
  assert.match(await mira.locator(".mr").innerText(), /1 more/);
  await s.click('.kr .mr');
  assert.equal(await mira.locator(".rw").count(), 5);
  await s.page.close();
});

test("an automation nobody's agent keeps sits with its owner's assistant, and one with nothing to say goes by its name", async () => {
  const s = await boot();
  const vy = s.page.locator(".kr", { has: s.page.locator('.kf[data-id="vy"]') });
  assert.equal(await vy.locator(".rw").count(), 2);
  assert.match(await vy.locator('.rw[data-id="a8"]').innerText(), /Blank one[\s\S]*Not on yet/);
  await s.page.close();
});

test("a row, a keeper and See team each open where they say", async () => {
  const s = await boot();
  await s.click('.rw[data-id="a1"]');
  await s.click('.kf[data-id="sage"]');
  await s.click('[data-a="team"]');
  const opened = (await s.events()).map((e: Opened) => e.open).filter(Boolean);
  assert.deepEqual(opened.map((o: Opened["open"]) => [o!.kind, o!.id ?? ""]), [["loop", "a1"], ["agent", "sage"], ["team", ""]]);
  await s.page.close();
});

test("at phone width nothing runs off the side", async () => {
  const s = await boot(420, "dark");
  assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= 420));
  await s.page.close();
});

test("a sentence said here goes to your assistant, in your chat with them", async () => {
  const s = await boot();
  assert.equal(await s.say("every Monday, send me last week's numbers"), true);
  await s.page.waitForFunction(() => (window as unknown as { __v2: { events: { open?: unknown }[] } }).__v2.events.some((e) => e.open));
  const opened = (await s.events()).map((e: Opened) => e.open).filter(Boolean);
  assert.deepEqual(opened.map((o: Opened["open"]) => [o!.kind, o!.id]), [["chat", "t_vy"]]);
  const sent = (await s.calls()).filter((c) => c.name === "autos.say");
  assert.deepEqual(sent.map((c) => (c.input as { text: string }).text), ["Set up an automation for me: every Monday, send me last week's numbers"]);
  await s.page.close();
});

test("two that do the same thing are told apart by their names, and someone else\u2019s private keeper is said by whose it is", async () => {
  const s = await boot();
  const all = await s.page.locator(".rw").allInnerTexts();
  assert.ok(all.some((t) => /Create a task[\s\S]*Priya\u2019s follow-up\./.test(t)), "the name is on the row, not only under the mouse");
  assert.match(await s.page.locator(".kr", { has: s.page.locator(".nof") }).locator(".kf b").innerText(), /Priya\u2019s Chief of Staff/);
  await s.page.close();
});

test("a stopped one is never behind the more button, and the keyboard goes on after it", async () => {
  const s = await boot();
  const mira = s.page.locator('.kr[data-k="mira"]');
  assert.equal(await mira.locator(".rw").first().getAttribute("data-id"), "a3");
  await mira.locator(".mr").focus();
  await s.page.keyboard.press("Enter");
  assert.equal(await s.page.evaluate(() => document.activeElement?.getAttribute("data-id")), "a5");
  await s.page.close();
});
