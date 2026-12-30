// After Start fresh, a member who is signed in on a phone: Vyre was open all the time, they come back to it, and the first start is there by itself. What they gave before (their AI, what they do) is not asked again.
// Real server and browser at phone size; the AI provider that checks the key is the shared stand-in. Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST).
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { joinMember, MEMBER_PASSWORD, ok } from "./support/crm-journey-kit.ts";
import { waitFor } from "./support/member-hour.ts";
import { open, PASSWORD, picture, step, toKey } from "./support/welcome-walk.ts";
import type { Page } from "./support/welcome-walk.ts";

const KEY = "sk-ant-api03-walkFIXTUREvalue0123456789abcdefghijklmnop"; // secret-scan: fake
const stepNow = (page: Page): Promise<string | null> => page.evaluate(() => document.querySelector(".v2-welcome")?.getAttribute("data-step") ?? null);

/** The phone goes back to Vyre from another app: a browser without a window never hides a page by itself, so the page is told what a phone tells it. */
async function comeBack(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

test("a member who left Vyre open on the phone makes their own new agent after Start fresh, and gives nothing twice", { timeout: 115_000 }, async (t) => {
  const w = await open(t);
  if (!w) return;
  await w.page.goto(w.on);
  await toKey(w.page);
  await w.page.click(`.lay.on [data-a="kept"]`);
  await step(w.page, "face");
  const at = new URL("/v2", w.page.url()).href;
  const space = { d: w.space, kind: "team" } as never;
  const owner = (await ok(space, "identity.sign_in", { username: "ilian", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" })).session.token as string;
  const mina = await joinMember(space, "mina", "Mina Ode");
  const names = async (): Promise<string[]> => ((await ok(space, "agents.list", {}, mina.token)).agents as { name: string }[]).map((a) => a.name);

  // before: their agent, their AI and one line about them
  const phone = await w.other();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(at);
  const inputs = phone.locator("input:visible");
  await inputs.nth(1).waitFor();
  await inputs.nth(0).fill("mina");
  await inputs.nth(1).fill(MEMBER_PASSWORD);
  await phone.keyboard.press("Enter");
  await step(phone, "face");
  await phone.fill(".lay.on .nm", "Pip");
  await phone.click(".lay.on .go");
  await step(phone, "ai");
  await phone.click(".floor .lay.on [data-si=provider][data-k=more]");
  await phone.click(".floor .lay.on [data-si=provider][data-k=key]");
  await phone.fill(".lay.on input[data-k=key]", KEY);
  await phone.press(".lay.on input[data-k=key]", "Enter");
  await phone.waitForSelector(".lay.on input[data-k=told]", { timeout: 60_000 });
  await phone.fill(".lay.on input[data-k=told]", "I plan weddings");
  await phone.click(".lay.on [data-a=send]");
  await phone.getByText("You plan weddings").waitFor();
  await phone.click(".lay.on [data-a=yes]");
  await phone.waitForSelector(".v2-welcome", { state: "detached" });
  assert.deepEqual(await names(), ["Pip"]);
  await comeBack(phone);
  await picture(phone, "fresh-0-before");
  assert.equal(await stepNow(phone), null, "somebody who has an agent is left alone when they come back");

  await ok(space, "backup.config_set", { target: { kind: "local", path: path.join(w.space.dir, "kept-backups") }, schedule: "0 3 * * *", enabled: true }, owner);
  const { space: id } = await ok(space, "agents.fresh_start.preview", {}, owner);
  assert.equal((await ok(space, "agents.fresh_start.run", { space: id, confirm: true, idempotencyKey: "fresh-1" }, owner)).started, true);
  await waitFor(async () => ((await names()).length ? null : true), 60_000, "Mina\u2019s old agent goes");

  await comeBack(phone);
  await step(phone, "face").catch(async (e) => {
    await picture(phone, "fresh-stuck");
    throw new Error(`coming back shows the old screen: ${(await phone.innerText("body")).slice(0, 200)}`, { cause: e });
  });
  await picture(phone, "fresh-1-face");
  await phone.emulateMedia({ colorScheme: "dark" });
  await picture(phone, "fresh-1-face-dark");
  await phone.fill(".lay.on .nm", "Kit");
  // coming back half way does not start it over
  await comeBack(phone);
  assert.equal(await phone.inputValue(".lay.on .nm"), "Kit");
  await phone.click(".lay.on .go");
  await phone.waitForFunction(() => document.querySelector(".v2-welcome")?.getAttribute("data-step") !== "face", undefined, { timeout: 30_000 });
  assert.notEqual(await stepNow(phone), "ai", "the AI is connected already, so it is not asked for");
  await step(phone, "knows"); // by way of "chats", which asks Memory first and goes on by itself when it knows something
  await phone.getByText("You plan weddings").or(phone.getByText("I plan weddings")).first().waitFor();
  assert.equal(await phone.locator("input[data-k=told]").count(), 0, "nor is what they do");
  await picture(phone, "fresh-2-knows-dark");
  await phone.click(".lay.on [data-a=yes]");
  await phone.waitForSelector(".v2-welcome", { state: "detached" });
  await picture(phone, "fresh-3-home-dark");
  assert.deepEqual(await names(), ["Kit"]);
  assert.ok((await ok(space, "agents.assistant_of", { personId: mina.personId }, mina.token)).agentId, "Kit is their own agent");

  // the page notes that this person has an agent once the server has said so: taken away first, its return means the question was answered
  await phone.evaluate(() => localStorage.removeItem("vyre.has-agent"));
  await phone.reload();
  await phone.waitForFunction(() => localStorage.getItem("vyre.has-agent") === "1", undefined, { timeout: 30_000 });
  await picture(phone, "fresh-4-reloaded");
  assert.equal(await stepNow(phone), null, "it does not come again");
  assert.deepEqual(w.broke, []);
});
