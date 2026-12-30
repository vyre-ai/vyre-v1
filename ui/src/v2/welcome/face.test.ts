// The face step in a real browser: what a person can change, which agent gets the name, and what they are told when it was not saved.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import type { FaceOpts } from "./tests/face-entry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = ["../tokens.css", "../faces/faces.css", "welcome.css", "face.css"].map((f) => fs.readFileSync(path.join(here, f), "utf8").replace(/^@import.*$/gm, "")).join("");
let browser: Promise<Browser> | null = null, script: Promise<string> | null = null;
after(async () => { await (await browser)?.close(); });

async function start(o: FaceOpts = {}, width = 1280): Promise<Page> {
  browser ??= chromium.launch({ args: ["--no-sandbox"] });
  script ??= build({ entryPoints: [path.join(here, "tests/face-entry.ts")], bundle: true, write: false, format: "iife", target: "es2022" }).then((r) => r.outputFiles[0]!.text);
  const page = await (await browser).newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  await page.setContent(`<style>html,body{margin:0}${css}</style><div id="app" class="v2" style="height:100vh"></div>`);
  await page.addScriptTag({ content: await script });
  await page.evaluate((x) => window.startFace(x), o);
  await page.waitForSelector(o.has?.face.startsWith("f.") ? ".v2-welcome[data-step=home]" : ".v2-welcome[data-step=face] .nm");
  return page;
}
const looks = (p: Page): Promise<string | null> => p.getAttribute(".who", "data-face");
const asked = (p: Page): Promise<{ cap: string; input: Record<string, unknown> }[]> => p.evaluate(() => window.__f.asked);
const home = (p: Page): Promise<unknown> => p.waitForFunction(() => window.__f.actions.some((a) => a.type === "welcome-done"));

test("arrows change the head and the body, dots the colour, and it goes round", async () => {
  const page = await start();
  assert.equal(await looks(page), "f.dome.sky.sprout");
  assert.equal(await page.getAttribute(".who", "data-state"), "resting"); // no AI yet
  await page.click("[aria-label=\"Next head\"]");
  await page.click("[aria-label=\"Previous body\"]");
  await page.click("[aria-label=Rose]");
  assert.equal(await looks(page), "f.square.rose.glasses");
  assert.equal(await page.getAttribute("[aria-label=Rose]", "aria-pressed"), "true");
  assert.equal(await page.locator(".dots [aria-pressed=true]").count(), 1);
  for (let i = 0; i < 10; i++) await page.click("[aria-label=\"Next head\"]");
  assert.equal(await looks(page), "f.square.rose.glasses");
  await page.click("text=Surprise me");
  assert.notEqual(await looks(page), "f.square.rose.glasses");
  await page.close();
});

test("without a name there is nothing to press; the name is on the button as text", async () => {
  const page = await start();
  assert.equal(await page.isDisabled(".go"), true);
  assert.equal(await page.textContent(".go"), "Give it a name");
  await page.keyboard.type("  <b>Sage"); // the name has the focus already
  assert.equal(await page.textContent(".go"), "Hello, <b>Sage");
  await page.fill(".nm", "   ");
  await page.press(".nm", "Enter");
  assert.equal(await page.isDisabled(".go"), true);
  assert.deepEqual((await asked(page)).filter((a) => a.cap === "agents.update" || a.cap === "agents.create"), []);
  await page.close();
});

test("the agent the person has gets the name and the face, and no second one is made", async () => {
  const page = await start({ mine: "agt_1" });
  await page.click("[aria-label=Mint]");
  await page.fill(".nm", "Sage");
  await page.press(".nm", "Enter");
  await home(page);
  assert.deepEqual((await asked(page)).filter((a) => a.cap === "agents.update" || a.cap === "agents.create"), [
    { cap: "agents.update", input: { agentId: "agt_1", patch: { name: "Sage", face: "f.dome.mint.sprout", role: "Chief of Staff" } } },
  ]);
  assert.deepEqual(await page.evaluate(() => window.__f.actions), [{ type: "welcome-done", agent: { id: "agt_1", name: "Sage", face: "f.dome.mint.sprout" } }]);
  await page.close();
});

test("a person with no agent gets one that is only theirs; a lost answer does not make two", async () => {
  const page = await start({ refuse: [{ cap: "agents.create", code: "network", message: "socket closed" }] });
  await page.fill(".nm", "Sage");
  await page.click(".go");
  await page.waitForSelector("[role=alert]:not([hidden])");
  assert.equal(await page.textContent("[role=alert]"), "Couldn’t reach Vyre. Try again.");
  await page.click(".go");
  await home(page);
  const made = (await asked(page)).filter((a) => a.cap === "agents.create").map((a) => a.input);
  assert.equal(made.length, 2);
  assert.equal(made[0]!["sharing"], "me");
  assert.ok(made[0]!["idempotencyKey"]);
  assert.deepEqual(made[0], made[1]);
  await page.close();
});

test("the agent becomes the person's Chief of Staff, a new one and one that was there", async () => {
  for (const [o, id] of [[{}, "agt_new"], [{ mine: "agt_1" }, "agt_1"], [{ facts: { how: "have" as const }, mine: "agt_1" }, "agt_1"]] as const) {
    const page = await start(o);
    await page.fill(".nm", "Sage");
    await page.click(".go");
    await home(page);
    assert.deepEqual((await asked(page)).at(-1), { cap: "agents.set_chief", input: { agentId: id } });
    await page.close();
  }
});

test("when the Chief of Staff step is refused, the person reads why, and pressing again does not make a second agent", async () => {
  const page = await start({ refuse: [{ cap: "agents.set_chief", code: "validation.precondition_failed", message: "Who else uses this agent cannot be checked right now." }] });
  await page.fill(".nm", "Sage");
  await page.click(".go");
  await page.waitForSelector("[role=alert]:not([hidden])");
  assert.equal(await page.textContent("[role=alert]"), "Who else uses this agent cannot be checked right now.");
  await page.fill(".nm", "Olive"); // another name after the refusal changes the agent that was made
  await page.click(".go");
  await home(page);
  const did = (await asked(page)).filter((a) => ["agents.create", "agents.update", "agents.set_chief"].includes(a.cap)).map((a) => [a.cap, a.input["agentId"] ?? a.input["name"]]);
  assert.deepEqual(did, [["agents.create", "Sage"], ["agents.set_chief", "agt_new"], ["agents.update", "agt_new"], ["agents.set_chief", "agt_new"]]);
  await page.close();
});

test("a taken name is said in plain words, for a new agent and for one that is there", async () => {
  for (const o of [
    { refuse: [{ cap: "agents.create", code: "validation.duplicate", message: "An agent with that name already exists." }] },
    { mine: "agt_1", refuse: [{ cap: "agents.update", code: "validation.bad_input", message: "A folder with that name already exists." }] },
  ]) {
    const page = await start(o);
    await page.fill(".nm", "Scout");
    await page.click(".go");
    await page.waitForSelector("[role=alert]:not([hidden])");
    assert.equal(await page.textContent("[role=alert]"), "The name Scout is taken. Try another one.");
    await page.fill(".nm", "Scouty");
    assert.equal(await page.isVisible("[role=alert]"), false);
    await page.click(".go");
    await home(page);
    await page.close();
  }
});

test("someone who was here before is welcomed back, and their agent keeps its job", async () => {
  const page = await start({ facts: { how: "have", name: "Maya" }, mine: "agt_1" });
  assert.equal(await page.textContent("h1"), "Welcome back, Maya. Your Chief of Staff gets a face and a name.");
  await page.fill(".nm", "Sage");
  await page.click(".go");
  await home(page);
  assert.deepEqual((await asked(page)).find((a) => a.cap === "agents.update")?.input, { agentId: "agt_1", patch: { name: "Sage", face: "f.dome.sky.sprout" } });
  await page.close();
});

test("coming back to this page shows the face and the name that were made, and changes the same agent", async () => {
  const page = await start({ facts: { agent: { id: "agt_7", name: "Sage", face: "f.hex.rose.cap" } } });
  assert.equal(await looks(page), "f.hex.rose.cap");
  assert.equal(await page.inputValue(".nm"), "Sage");
  await page.fill(".nm", "Olive");
  await page.click(".go");
  await home(page);
  assert.deepEqual((await asked(page)).map((a) => [a.cap, a.input["agentId"]]), [["agents.update", "agt_7"], ["agents.set_chief", "agt_7"]]);
  await page.close();
});

test("on a phone everything is inside the page", async () => {
  const page = await start({}, 420);
  const out = await page.evaluate(() => [...document.querySelectorAll(".lay.on button, .lay.on input")].filter((e) => { const b = e.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth || b.bottom > innerHeight; }).map((e) => e.getAttribute("aria-label") ?? e.textContent));
  assert.deepEqual(out, []);
  await page.close();
});

test("an agent that was named on another device is not asked about again, and nothing is changed", async () => {
  const page = await start({ mine: "agt_1", has: { name: "Rexona", face: "f.dome.mint.sprout" } });
  await home(page);
  assert.deepEqual((await asked(page)).map((a) => a.cap), ["identity.whoami", "agents.assistant_of", "agents.get"]);
  assert.deepEqual(await page.evaluate(() => window.__f.actions), [{ type: "welcome-done", agent: { id: "agt_1", name: "Rexona", face: "f.dome.mint.sprout" } }]);
  await page.close();
});

test("an agent still wearing the face it was born with is asked about", async () => {
  const page = await start({ mine: "agt_1", has: { name: "Assistant", face: "assistant" } });
  assert.equal(await page.isVisible(".go"), true);
  await page.close();
});

test("Surprise me fills in a name, gives another one next time, and keeps a name the person typed", async () => {
  const page = await start();
  await page.click("text=Surprise me");
  const first = await page.inputValue(".nm");
  assert.ok(first);
  assert.equal(await page.textContent(".go"), `Hello, ${first}`);
  await page.click("text=Surprise me");
  assert.notEqual(await page.inputValue(".nm"), first);
  await page.fill(".nm", "Sage");
  await page.click("text=Surprise me");
  assert.equal(await page.inputValue(".nm"), "Sage");
  await page.close();
});
