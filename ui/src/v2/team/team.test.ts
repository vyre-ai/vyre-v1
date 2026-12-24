// Team as a person meets it, on its sample set in a real browser.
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

test("the team shows every agent, the New agent card and the people", async () => {
  const s = await boot();
  const names = await s.page.locator(".gr .ag b").allInnerTexts();
  assert.deepEqual([...names].sort(), ["Mira", "New agent", "Otto", "Rook", "Sage", "Simba"]);
  assert.equal(names.at(-1), "New agent");
  assert.match(await s.page.locator('.ag[data-id="simba"] .nw').innerText(), /Joined from outside/);
  assert.match(await s.page.locator(".ppl").innerText(), /Jordan, you[\s\S]*Priya/);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("About: a line moves when pressed, a money line does not, and a rule can be added and removed", async () => {
  const s = await boot("mira");
  await s.click('.tabs [data-k="about"]');
  await s.click('.may [data-k="send"]');
  await s.waitFor('.may [data-k="send"][data-asks="1"]');
  assert.equal(await s.page.locator(".may [data-k=pay]").count(), 0, "money cannot be pressed");
  await s.click('[data-a="edit"][data-k="rule"]');
  await s.page.locator("form input").fill("Always say the price <b>first</b>");
  await s.page.locator("form input").press("Enter");
  await s.page.locator(".rl", { hasText: "Always say the price <b>first</b>" }).waitFor();
  assert.equal(await s.page.locator(".rl b").count(), 0, "a rule is only text");
  await s.page.locator(".rl", { hasText: "Always say" }).locator("button").click();
  await s.page.locator(".rl", { hasText: "Always say" }).waitFor({ state: "detached" });
  await s.page.close();
});

test("removing an agent asks first, then it is gone from the team", async () => {
  const s = await boot("sage");
  await s.click('[data-a="ask"]');
  await s.click('[data-a="remove"]');
  await s.waitFor(".gr .ag");
  assert.equal(await s.page.locator('.ag[data-id="sage"]').count(), 0);
  assert.match(await s.page.locator('[role="status"]').innerText(), /Sage left the team/);
  await s.page.close();
});

test("a person shows the agents they made, and Escape goes back to everyone", async () => {
  const s = await boot();
  await s.click('.ppl [data-id="usr_priya"]');
  await s.waitFor(".agr");
  assert.deepEqual(await s.page.locator(".agr b").allInnerTexts(), ["Otto"]);
  await s.page.locator(".agr").press("Escape");
  await s.waitFor(".gr .ag");
  await s.click('[data-a="invite"]');
  assert.ok((await s.events()).some((e: Opened) => e.open?.kind === "settings" && e.open.view === "team"));
  await s.page.close();
});

test("Escape goes back to everyone right after a profile is opened", async () => {
  const s = await boot();
  await s.click('.ag[data-id="mira"]');
  await s.waitFor(".thr");
  await s.page.evaluate(() => (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await s.waitFor(".gr .ag");
  await s.page.close();
});

test("See automations asks the app for the Automations list", async () => {
  const s = await boot();
  await s.click('[data-a="autos"]');
  const opened = (await s.events()).map((e: Opened) => e.open).filter(Boolean);
  assert.deepEqual(opened.map((o: Opened["open"]) => o!.kind), ["autos"]);
  await s.page.close();
});

test("an owner suspends a person after a yes, and can let them back in", async () => {
  const s = await boot();
  await s.click('.ppl [data-id="usr_priya"]');
  await s.click('[data-a="suspend-ask"]');
  assert.match(await s.page.locator(".fin").innerText(), /Suspend Priya\?[\s\S]*can't sign in/);
  await s.click('[data-a="suspend"]');
  await s.waitFor('[data-a="letback"]');
  assert.equal(await s.page.locator("aside .st").innerText(), "Suspended");
  await s.click('aside [data-a="all"]');
  await s.waitFor(".gr .ag");
  assert.match(await s.page.locator('.ppl [data-id="usr_priya"]').innerText(), /Suspended/);
  await s.click('.ppl [data-id="usr_priya"]');
  await s.click('[data-a="letback"]');
  await s.waitFor('[data-a="suspend-ask"]');
  assert.equal(await s.page.locator("aside .st").innerText(), "");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("nobody is offered to suspend themselves", async () => {
  const s = await boot();
  await s.click('.ppl [data-id="usr_jordan"]');
  await s.waitFor(".on .big");
  assert.equal(await s.page.locator('[data-a="suspend-ask"]').count(), 0);
  await s.page.close();
});
