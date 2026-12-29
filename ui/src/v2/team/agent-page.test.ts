// An agent's page: what else it offers beside its threads, and what the box does there. On the sample set in a real browser.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
const boot = async (id?: string) => {
  const s = await openSurface("team", { view: "", ...(id ? { id } : {}), now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(id ? ".on .big" : ".gr .ag");
  return s;
};
type Opened = { open?: { kind: string; id?: string; view?: string; title?: string } };

test("an agent opens on its threads, and a thread or Talk opens a chat", async () => {
  const s = await boot();
  await s.click('.ag[data-id="mira"]');
  await s.waitFor(".thr");
  assert.equal(await s.page.locator(".thr").count(), 4);
  assert.deepEqual(await s.page.locator(".ths > p").allInnerTexts(), ["Only you", "Shared", "In projects"], "the main chat stands first, without a heading");
  assert.deepEqual(await s.page.locator(".thr b").allInnerTexts(), ["Main chat", "Clinics to write to", "What to charge", "Version 3 of the clinic email"]);
  assert.match(await s.page.locator('.thr[data-id="t_price"] .rd [title="Priya"]').innerText(), /P/);
  assert.match(await s.page.locator('.thr[data-id="t_emails"]').innerText(), /Send version 3 to 40 clinics\?[\s\S]*Clinic outreach/);
  assert.match(await s.page.locator("aside .st").innerText(), /Waiting for you/);
  await s.click('.thr[data-id="t_emails"]');
  await s.click('aside [data-a="talk"]');
  const opened = (await s.events()).map((e: Opened) => e.open).filter(Boolean);
  assert.deepEqual(opened.map((o: Opened["open"]) => [o!.kind, o!.id]), [["chat", "t_emails"], ["agent", "mira"]]);
  await s.page.close();
});

test("an agent with no threads says so", async () => {
  const s = await boot("sage");
  assert.equal(await s.page.locator('.tabs [data-k="about"]').getAttribute("aria-selected"), "true", "with no threads the page opens on About");
  await s.click('.tabs [data-k="threads"]');
  assert.match(await s.page.locator(".none").innerText(), /No threads yet/);
  await s.page.close();
});

test("Huddle on an agent's page starts in the main chat with it", async () => {
  const s = await boot("mira");
  await s.click('aside [data-a="huddle"]');
  await s.page.waitForTimeout(0);
  const opened = (await s.events()).map((e: Opened) => e.open).filter(Boolean);
  assert.deepEqual(opened.map((o: Opened["open"]) => [o!.kind, o!.id, o!.view]), [["huddle", "t_main", "huddle"]]);
  await s.page.close();
});

test("on an agent's page the box says who it goes to, and what is typed is sent in the main chat", async () => {
  const s = await boot("mira");
  assert.ok((await s.events()).some((e) => e.action?.type === "title" && (e.action as { title?: string }).title === "Mira"), "the window is called after the agent");
  assert.equal(await s.say("Ship it on Friday"), true);
  await s.page.waitForTimeout(0);
  assert.deepEqual((await s.calls()).filter((c) => c.kind === "act").map((c) => c.name), ["team.main", "team.post"]);
  assert.deepEqual((await s.events()).map((e: Opened) => e.open).filter(Boolean).map((o) => [o!.kind, o!.id]), [["chat", "t_main"]]);
  await s.page.close();
});

test("pressing the model on an agent's page lists what can be picked, and one press saves it", async () => {
  const s = await boot("mira");
  await s.click('.tabs [data-k="about"]');
  await s.click('.ln [data-k="model"]');
  await s.waitFor(".mods [data-a=model]");
  assert.deepEqual(await s.page.locator(".mods button").allInnerTexts(), ["The usual model", "Sonnet 5.5", "Opus 5.5"]);
  assert.equal(await s.page.locator('.mods [aria-pressed="true"]').innerText(), "Sonnet 5.5");
  await s.click('.mods [data-id="claude-opus-5-5"]');
  await s.page.waitForFunction(() => !document.querySelector(".mods"));
  assert.match(await s.page.locator('.ln [data-k="model"]').innerText(), /^Opus 5\.5$/);
  await s.click('.ln [data-k="model"]');
  await s.page.keyboard.press("Escape");
  assert.equal(await s.page.locator(".mods").count(), 0);
  await s.page.close();
});

test("a very long name keeps the column its width, stops at two lines, and the button reads Talk", async () => {
  const s = await boot("mira");
  assert.equal(await s.page.locator('aside [data-a="talk"]').innerText(), "Talk");
  assert.equal(await s.page.locator("aside .nmp").getAttribute("dir"), "auto");
  for (const name of ["Bartholomewmaximiliankonstantinopolousvanderbiltsonhousenx", "مساعد المبيعات والتسويق وخدمة العملاء الخاص بفريق الشمال الكبير"]) {
    const got = await s.page.locator("aside .nmp").evaluate((el, text) => {
      el.textContent = text;
      const height = el.getBoundingClientRect().height;
      return { column: el.parentElement!.getBoundingClientRect().width, width: el.getBoundingClientRect().width, lines: Math.round(height / parseFloat(getComputedStyle(el).lineHeight)) };
    }, name);
    assert.deepEqual([got.column, got.lines], [220, 2], name);
    assert.ok(got.width <= 220, `the name is ${got.width} wide`);
  }
  await s.page.close();
});

test("the name, colour and voice are changed on the page", async () => {
  const s = await boot("mira");
  await s.click(".tabs [data-k=\"about\"]");
  await s.click("aside button.nmp");
  await s.page.locator(".ed1 input").fill("Mira Sen");
  await s.click(".ed1 button[type=\"submit\"]");
  await s.waitFor("aside button.nmp");
  assert.equal(await s.page.locator("aside .nmp").innerText(), "Mira Sen");
  await s.click("[data-k=\"colour\"]");
  await s.click(".pks [data-v=\"moss\"]");
  await s.page.waitForTimeout(50);
  assert.match(await s.page.locator("[data-k=\"colour\"]").innerText(), /Moss/);
  await s.click("[data-k=\"voice\"]");
  await s.click(".mods button:has-text(\"Adam\")");
  await s.page.waitForTimeout(50);
  assert.equal(await s.page.locator("[data-k=\"voice\"]").innerText(), "Adam");
  await s.page.close();
});

test("a voice another agent has is refused in the server's words", async () => {
  const s = await boot("mira");
  await s.click(".tabs [data-k=\"about\"]");
  await s.click("[data-k=\"voice\"]");
  await s.click(".mods button:has-text(\"Rachel\")");
  await s.page.waitForTimeout(50);
  assert.match(await s.page.locator(".v2-team").innerText(), /already has that voice/);
  assert.equal(await s.page.locator("[data-k=\"voice\"]").innerText(), "Automatic");
  await s.page.close();
});
