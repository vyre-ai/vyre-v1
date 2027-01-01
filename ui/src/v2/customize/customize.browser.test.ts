// The Customize bar in a real browser: it opens on the screen you are on, a press marks and does not use, and what is typed goes to your agent.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

after(closeBrowser);

/* from the account menu, as a person does */
const choose = async (s: Opened): Promise<void> => {
  await s.click('[data-act="me"]');
  await s.click('.x7-acct [data-k="customize"]');
  await s.waitFor(".x7-cz");
};
const said = async (s: Opened): Promise<string[]> => (await s.calls()).filter((c) => c.name === "shell.home.say").map((c) => (c as unknown as { input: { text: string } }).input.text);

test("the bar opens over the same screen, and Escape and the cross put it away", async () => {
  const s = await openSurface("shell");
  await choose(s);
  assert.equal(await s.count(".v2-settings"), 0, "Settings did not open");
  assert.equal(await s.page.evaluate(() => document.querySelector<HTMLInputElement>(".x7-cz input")!.placeholder), "Change anything. Press it, or say it.");
  await s.press(".x7-cz input", "Escape");
  assert.equal(await s.count(".x7-cz"), 0);
  await choose(s);
  await s.click('[data-cz="close"]');
  assert.equal(await s.count(".x7-cz"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a press marks the part and does not use it, and the words go to the agent with it", async () => {
  const s = await openSurface("shell");
  await choose(s);
  await s.click(".sg-need");
  assert.equal(await s.count(".sg-tray"), 0, "the panel did not open");
  assert.equal(await s.count(".sg-need.x7-cz-mark, .sg-need .x7-cz-mark"), 1);
  assert.deepEqual(await said(s), [], "a press sends nothing");
  /* from the keyboard too: pressing the same part again takes the mark off */
  await s.press(".sg-need", "Enter");
  assert.equal(await s.count(".x7-cz-mark"), 0);
  await s.press(".sg-need", "Enter");
  assert.equal(await s.count(".x7-cz-mark"), 1);
  assert.equal(await s.count(".sg-tray"), 0);
  await s.fill(".x7-cz input", "make this calmer");
  await s.press(".x7-cz input", "Enter");
  assert.equal(await s.count(".x7-cz, .x7-cz-mark"), 0);
  await s.page.waitForFunction(() => document.querySelector(".sg-pane") !== null);
  const words = await said(s);
  assert.equal(words.length, 1);
  assert.match(words[0]!, /^About the Home screen, the part that reads ".+": make this calmer$/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the list button opens Settings, and with nothing marked only the screen is named", async () => {
  const s = await openSurface("shell");
  await choose(s);
  await s.click('[data-cz="settings"]');
  assert.equal(await s.count(".x7-cz"), 0);
  await s.waitFor(".sg-pane");
  await choose(s);
  await s.fill(".x7-cz input", "bigger words");
  await s.click('[data-cz="send"]');
  await s.page.waitForFunction(() => !document.querySelector(".x7-cz"));
  assert.deepEqual(await said(s), ["About the Settings screen: bigger words"]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("on the Vault nothing is sent, so a key cannot reach an agent", async () => {
  const s = await openSurface("shell");
  await s.click('[data-act="me"]');
  await s.page.evaluate(() => document.querySelector(".x7-acct")!.insertAdjacentHTML("beforeend", '<button id="zz-vault" data-act="open-tool" data-k="vault">Vault</button>'));
  await s.click("#zz-vault");
  await s.waitFor(".sg-pane");
  await choose(s);
  await s.fill(".x7-cz input", "sk-not-a-real-key");
  await s.press(".x7-cz input", "Enter");
  assert.match(await s.text(".x7-cz-note"), /Nothing is sent from the Vault/);
  assert.deepEqual(await said(s), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
