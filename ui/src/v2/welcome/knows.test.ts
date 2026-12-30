// "Here is what I understood" in a real browser: when it reads, what can be corrected, and that only what the person said yes to is kept.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { mine, you } from "./knows.ts";
import type { KnowsOpts } from "./tests/knows-entry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = ["../tokens.css", "../faces/faces.css", "welcome.css", "knows.css"].map((f) => fs.readFileSync(path.join(here, f), "utf8").replace(/^@import.*$/gm, "")).join("");
let browser: Promise<Browser> | null = null, script: Promise<string> | null = null;
after(async () => { await (await browser)?.close(); });

const chat = { conversationId: "isc_1", at: 1, provider: "codex", say: "Hi" };
const work = (name: string): unknown => ({ name, last: 1, quiet: false, chats: [chat, { ...chat, conversationId: `isc_${name.slice(0, 4)}` }] });
const LEARNED = { about: ["You run {an online shop for garden tools}.", "You like {short answers} for your customers."], work: [work("Spring launch"), work("Shop move"), work("Tool <b>guide")], read: 80, total: 188 };

async function start(o: KnowsOpts = {}, width = 1280): Promise<Page> {
  browser ??= chromium.launch({ args: ["--no-sandbox"] });
  script ??= build({ entryPoints: [path.join(here, "tests/knows-entry.ts")], bundle: true, write: false, format: "iife", target: "es2022" }).then((r) => r.outputFiles[0]!.text);
  const page = await (await browser).newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  await page.setContent(`<style>html,body{margin:0}${css}</style><div id="app" class="v2" style="height:100vh"></div>`);
  await page.addScriptTag({ content: await script });
  await page.evaluate((x) => window.startKnows(x), { learned: LEARNED, facts: { apps: ["Codex"] }, ...o });
  await page.waitForSelector(".v2-welcome:not([data-step=wait])"); // with nothing to read it is home at once
  return page;
}
const lines = (p: Page): Promise<string[]> => p.locator(".kn p").allTextContents();
const kept = (p: Page): Promise<unknown[]> => p.evaluate(() => window.__k.asked.filter((a) => a.cap === "memory.profile.add").map((a) => a.input));
const home = (p: Page): Promise<unknown> => p.waitForFunction(() => window.__k.actions.some((a) => a.type === "welcome-done"));
const priv = (text: string): unknown => ({ text, to: "private" });

test("it reads when the newest chats are in, not before, and the chats go by meanwhile", async () => {
  const page = await start({ waits: true, held: true, titles: ["Fix <i>labels", "Order seeds"] });
  await page.waitForSelector(".now");
  assert.equal(await page.textContent("h1"), "Getting to know you.");
  assert.equal(await page.getAttribute(".who", "data-state"), "thinking");
  assert.deepEqual(await page.evaluate(() => window.__k.asked), []);
  await page.evaluate(() => window.__k.chatsIn());
  await page.waitForSelector(".now b");
  assert.equal(await page.textContent(".now b"), "Fix <i>labels");
  await page.evaluate(() => window.__k.tick(900));
  assert.equal(await page.textContent(".now b"), "Order seeds");
  await page.evaluate(() => window.__k.answer());
  await page.waitForSelector(".kn");
  assert.equal(await page.textContent("h1"), "Here is what I understood. Fix what is wrong.");
  assert.equal(await page.getAttribute(".who", "data-state"), "awake");
  assert.deepEqual(await lines(page), ["You run an online shop for garden tools.", "You like short answers for your customers.", "You are working on Spring launch, Shop move and Tool <b>guide."]);
  assert.match((await page.textContent(".src"))!, /^From the first words of your 80 newest chats\. Kept in Memory, only you see it\.$/);
  await page.close();
});

test("a corrected line and a left out piece of work: only what is left is kept, in the person's private part", async () => {
  const page = await start();
  await page.waitForSelector(".kn");
  assert.deepEqual(await kept(page), []); // nothing before the yes
  await page.locator(".kn [contenteditable]").first().fill("a tree nursery");
  await page.locator(".kn [contenteditable]").first().press("Enter");
  await page.click("text=Shop move");
  assert.equal(await page.getAttribute("text=Shop move", "aria-pressed"), "false");
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual(await kept(page), [priv("I run a tree nursery."), priv("I like short answers for my customers."), priv("I am working on Spring launch and Tool <b>guide.")]);
  assert.deepEqual((await page.evaluate(() => window.__k.saves.at(-1)))?.facts.work, ["Spring launch", "Tool <b>guide"]);
  await page.close();
});

test("a part that was wiped out takes its sentence with it, and with all work left out nothing is said about work", async () => {
  const page = await start();
  await page.waitForSelector(".kn");
  await page.locator(".kn [contenteditable]").first().fill("");
  for (const w of ["Spring launch", "Shop move", "guide"]) await page.click(`.kn button:has-text("${w}")`);
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual(await kept(page), [priv("I like short answers for my customers.")]);
  await page.close();
});

test("a save that failed is said, and pressing again does not keep a line twice", async () => {
  const page = await start({ refuse: [{ cap: "memory.profile.add", code: "network", nth: 2 }] });
  await page.click("text=That’s me");
  await page.waitForSelector("[role=alert]:not([hidden])");
  assert.equal(await page.textContent("[role=alert]"), "Couldn’t reach Vyre. Try again.");
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual((await kept(page)).map((k) => (k as { text: string }).text.slice(0, 9)), ["I run an ", "I like sh", "I like sh", "I am work"]);
  await page.close();
});

for (const lost of [false, true])
  test(`a line that was changed or wiped after a save that failed does not stay in Memory${lost ? ", also when the answer was lost" : ""}`, async () => {
    const page = await start({ refuse: [{ cap: "memory.profile.add", code: "network", nth: lost ? 2 : 3, lost }] });
    await page.click("text=That’s me");
    await page.waitForSelector("[role=alert]:not([hidden])");
    const parts = page.locator(".kn [contenteditable]");
    await parts.nth(0).fill("a bike shop");
    await parts.nth(1).fill("");
    await page.click("text=That’s me");
    await home(page);
    const memory = await page.evaluate(() => window.__k.memory.map((f) => f.text));
    assert.deepEqual(memory.sort(), ["I am working on Spring launch, Shop move and Tool <b>guide.", "I run a bike shop."]);
    await page.close();
  });

for (const lost of [false, true])
  test(`after a reload in the middle of saving, a line that is corrected then does not stay beside the new one${lost ? ", also when the answer was lost" : ""}`, async () => {
    const cut = await start({ refuse: [{ cap: "memory.profile.add", code: "network", nth: 2, lost }] });
    await cut.locator(".kn [contenteditable]").first().fill("a bike shop"); // corrected before the line dropped: the AI never said this one
    await cut.click("text=That’s me");
    await cut.waitForSelector("[role=alert]:not([hidden])");
    const was = await cut.evaluate(() => ({ memory: window.__k.memory, facts: window.__k.saves.at(-1)!.facts }));
    assert.ok(was.memory.some((f) => f.text === "I run a bike shop."));
    await cut.close();
    const page = await start(was);
    await page.locator(".kn [contenteditable]").nth(0).fill("a tree nursery");
    await page.locator(".kn [contenteditable]").nth(1).fill("long answers");
    await page.click("text=That’s me");
    await home(page);
    const end = await page.evaluate(() => ({ memory: window.__k.memory.map((f) => f.text), facts: window.__k.saves.at(-1)!.facts }));
    assert.deepEqual(end.memory.sort(), ["I am working on Spring launch, Shop move and Tool <b>guide.", "I like long answers for my customers.", "I run a tree nursery."]);
    assert.equal(end.facts.saving, undefined); // nothing left lying about once it is done
    await page.close();
  });

test("when the place can not be kept, no line goes into Memory yet", async () => {
  const page = await start({ placeFails: 1 });
  await page.click("text=That’s me");
  await page.waitForSelector("[role=alert]:not([hidden])");
  assert.deepEqual(await kept(page), []);
  await page.click("text=That’s me");
  await home(page);
  assert.equal((await kept(page)).length, 3);
  await page.close();
});

test("paused AI and an account that can not be used are said, with a way on", async () => {
  for (const [no, said] of [[{ code: "permission.limit", reason: "spend_paused" }, "All AI is paused in this Space."], [{ code: "validation.precondition_failed", reason: "no_account" }, "Your AI account can not be used right now."], [{ code: "permission.license_required" }, "Reading your chats needs a license code."]] as const) {
    const page = await start({ refuse: [{ cap: "sessions.learn", ...no }] });
    await page.waitForSelector("text=go on without");
    assert.ok((await page.textContent(".kn-why"))!.includes(said));
    await page.click("text=go on without");
    await home(page);
    await page.close();
  }
});

test("work that was left out is settled, so Home does not offer it", async () => {
  const page = await start();
  await page.click("text=Shop move");
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual(await page.evaluate(() => window.__k.asked.filter((a) => a.cap === "sessions.settle_work").map((a) => a.input)), [{ conversationIds: ["isc_1", "isc_Shop"] }]);
  await page.close();
});

test("an answer that does not start with I stays in the person's own words", async () => {
  for (const [about, shown] of [["We roof houses", "We roof houses."], ["Our company sells you tea!", "Our company sells you tea!"], ["Marketing for a law firm.", "Marketing for a law firm."]]) {
    const page = await start({ facts: { apps: [], about: about! } });
    await page.waitForSelector(".kn");
    assert.deepEqual(await lines(page), [shown]);
    await page.click("text=That’s me");
    await home(page);
    assert.deepEqual(await kept(page), [priv(shown!)]);
    await page.close();
  }
});

test("nothing came back: try again, or go on without", async () => {
  const page = await start({ refuse: [{ cap: "sessions.learn", code: "provider.unavailable" }] });
  await page.click("text=Try again");
  await page.waitForSelector(".kn");
  await page.close();
  const none = await start({ learned: { about: [], work: [], read: 0, total: 0 }, came: { brought: 0, failed: 3 } }); // they were there and none came in
  await none.waitForSelector("text=go on without");
  assert.equal(await none.textContent("h1"), "I could not read them just now.");
  await none.click("text=go on without");
  await home(none);
  assert.deepEqual(await kept(none), []);
  await none.close();
});

test("nothing to read is no mistake: no chats, no AI account or a company go straight on", async () => {
  const empty = { about: [], work: [], read: 0, total: 0 };
  for (const o of [{ learned: empty }, { learned: empty, came: { brought: 0, failed: 0 } }, { refuse: [{ cap: "sessions.learn", code: "validation.precondition_failed" }] }] as KnowsOpts[]) {
    const page = await start(o);
    await home(page);
    assert.deepEqual(await kept(page), []);
    assert.equal(await page.locator("text=I could not read them").count(), 0);
    await page.close();
  }
});

test("without chats the person's own words stand there, and no AI is asked", async () => {
  const page = await start({ facts: { apps: [], about: "I run my <b>studio" } });
  await page.waitForSelector(".kn");
  assert.equal(await page.textContent("h1"), "Got it. I’ll learn the rest as we work.");
  assert.deepEqual(await lines(page), ["You run your <b>studio."]);
  assert.match((await page.textContent(".src"))!, /^From what you told me\./);
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual(await page.evaluate(() => window.__k.asked), [{ cap: "memory.profile.add", input: priv("I run my <b>studio.") }]);
  await page.close();
});

test("on a phone nothing is wider than the page", async () => {
  const page = await start({}, 420);
  await page.waitForSelector(".kn");
  assert.equal(await page.evaluate(() => { const w = document.querySelector(".win")!; return w.scrollWidth > w.clientWidth; }), false);
  await page.close();
});

test("the person's words are turned round, and back again", () => {
  assert.equal(you("I'm a florist, and I love my shop!"), "You’re a florist, and you love your shop");
  assert.equal(you("I run a shop. I also teach."), "You run a shop. You also teach");
  assert.equal(mine("You’re a florist, and you love your shop."), "I’m a florist, and I love my shop.");
  assert.equal(mine("Clients call you when you are away."), "Clients call me when I am away.");
});

const BEFORE = [{ factId: "f1", text: "I run a studio." }, { factId: "f2", text: "I like short answers." }];
const texts = (p: Page): Promise<string[]> => p.evaluate(() => window.__k.memory.map((f) => f.text));

test("somebody who was here before sees what they said then, and only what they change is written", async () => {
  const page = await start({ facts: { apps: [], known: true }, memory: BEFORE });
  await page.waitForSelector(".kn");
  assert.equal(await page.textContent("h1"), "Here is what I know about you. Fix what is wrong.");
  assert.deepEqual(await lines(page), ["I run a studio.", "I like short answers."]);
  await page.locator(".kn [contenteditable]").nth(0).fill("I run two studios.");
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual(await kept(page), [priv("I run two studios.")]);
  assert.deepEqual(await texts(page), ["I like short answers.", "I run two studios."]);
  assert.equal(await page.evaluate(() => window.__k.asked.some((a) => a.cap === "sessions.learn")), false);
  await page.close();
});

test("when the new words can not be saved, the old ones are still there", async () => {
  const page = await start({ facts: { apps: [], known: true }, memory: BEFORE, refuse: [{ cap: "memory.profile.add", code: "network" }] });
  await page.locator(".kn [contenteditable]").nth(0).fill("I run two studios.");
  await page.click("text=That’s me");
  await page.waitForSelector("[role=alert]:not([hidden])");
  assert.deepEqual(await texts(page), ["I run a studio.", "I like short answers."]);
  await page.close();
});

test("a long Memory shows the first lines and leaves the rest alone", async () => {
  const page = await start({ facts: { apps: [], known: true }, memory: Array.from({ length: 13 }, (_, i) => ({ factId: `f${i}`, text: `Line <b>${i}` })) });
  await page.waitForSelector(".kn");
  assert.equal((await lines(page)).length, 10);
  assert.match((await page.textContent(".src"))!, /3 more lines stay there as they are\./);
  await page.click("text=That’s me");
  await home(page);
  assert.equal((await texts(page)).length, 13);
  assert.deepEqual(await kept(page), []);
  await page.close();
});

test("closing the app before the yes keeps what was typed and what was left out", async () => {
  const cut = await start();
  await cut.locator(".kn [contenteditable]").nth(0).fill("a <b>bike shop");
  await cut.locator(".kn [contenteditable]").nth(1).fill("");
  await cut.click("text=Shop move");
  await cut.evaluate(() => window.__k.tick(400));
  const facts = await cut.evaluate(() => window.__k.saves.at(-1)!.facts);
  assert.deepEqual(await kept(cut), []);
  await cut.close();
  const page = await start({ facts });
  await page.waitForSelector(".kn");
  assert.deepEqual((await lines(page)).slice(0, 2), ["You run a <b>bike shop.", "You like  for your customers."]);
  assert.equal(await page.getAttribute("text=Shop move", "aria-pressed"), "false");
  await page.click("text=That’s me");
  await home(page);
  assert.deepEqual(await kept(page), [priv("I run a <b>bike shop."), priv("I am working on Spring launch and Tool <b>guide.")]);
  const end = await page.evaluate(() => window.__k.saves.at(-1)!.facts);
  assert.deepEqual([end.fixes, end.left], [undefined, undefined]);
  await page.close();
});

const saved = (p: Page): Promise<{ facts: NonNullable<KnowsOpts["facts"]> }> => p.evaluate(() => window.__k.saves.at(-1)! as { facts: object });
const FIX = ".kn [contenteditable]";

test("a correction is kept when Go back is pressed right after typing", async () => {
  const p = await start({});
  await p.waitForSelector(FIX);
  await p.locator(FIX).first().fill("a bike shop");
  await p.click("text=Go back");
  assert.match(JSON.stringify((await saved(p)).facts.fixes), /bike shop/);
});

test("a correction is kept when the yes comes right after typing, takes a while and then fails", async () => {
  const p = await start({ slowMemory: true, refuse: [{ cap: "memory.profile.add", code: "network" }] });
  await p.waitForSelector(FIX);
  await p.locator(FIX).first().fill("a bike shop");
  await p.evaluate(() => { document.querySelector<HTMLElement>("[data-a=yes]")!.click(); window.__k.tick(500); });
  await p.waitForSelector("[role=alert]:not([hidden])");
  assert.match(JSON.stringify((await saved(p)).facts.fixes), /bike shop/);
});

test("What do you do: a half typed answer is there again after a reload, and is not taken as sent", async () => {
  const p = await start({ at: "chats", facts: {} });
  await p.waitForSelector("[data-k=told]");
  await p.fill("[data-k=told]", "I run a bakery");
  await p.evaluate(() => window.__k.tick(500));
  const q = await start({ at: "chats", facts: (await saved(p)).facts });
  await q.waitForSelector("[data-k=told]");
  assert.equal(await q.inputValue("[data-k=told]"), "I run a bakery");
  assert.equal(await q.textContent("h1"), "What do you do?");
});

test("a corrected line that was kept while the old one could not be taken out is shown once, also after more typing, and only it stays", async () => {
  const p = await start({ facts: { known: true }, memory: [{ factId: "f1", text: "I run a tea shop." }, { factId: "f2", text: "I like short answers." }], refuse: [{ cap: "memory.forget", code: "network" }] });
  await p.waitForSelector(FIX);
  await p.locator(FIX).first().fill("I run a bike shop.");
  await p.click("text=That\u2019s me");
  await p.waitForSelector("[role=alert]:not([hidden])");
  const again = async (from: Page): Promise<Page> => {
    const was = await from.evaluate(() => ({ memory: window.__k.memory, facts: window.__k.saves.at(-1)!.facts }));
    const q = await start(was);
    await q.waitForSelector(FIX);
    return q;
  };
  const q = await again(p);
  assert.deepEqual(await lines(q), ["I like short answers.", "I run a bike shop."]);
  await q.locator(FIX).first().fill("I like long answers.");
  await q.evaluate(() => window.__k.tick(500));
  const r = await again(q);
  assert.deepEqual(await lines(r), ["I like long answers.", "I run a bike shop."]);
  await r.click("text=That\u2019s me");
  await home(r);
  assert.deepEqual((await r.evaluate(() => window.__k.memory.map((f) => f.text))).sort(), ["I like long answers.", "I run a bike shop."]);
});

test("None of these while Memory is slow: nothing else can be pressed until it answers", async () => {
  const p = await start({ at: "chats", chats: true, slowMemory: true, facts: {} });
  await p.click("[data-a=none]");
  assert.equal(await p.locator("[data-a=bring]").isDisabled(), true);
  assert.equal(await p.locator("[data-a=none]").isDisabled(), true);
  await p.evaluate(() => window.__k.memoryIn());
  await p.waitForSelector("[data-k=told]");
});

test("nothing to look for, as on a phone, and Memory is slow: the page does not say that it looks for chats", async () => {
  const p = await start({ at: "chats", slowMemory: true, facts: {} });
  await p.waitForFunction(() => window.__k.asked.some((a) => a.cap === "memory.profile.get"));
  assert.equal((await p.textContent(".under"))?.trim(), "");
  await p.evaluate(() => window.__k.memoryIn());
  await p.waitForSelector("[data-k=told]");
});
