// The one Share window, as a person meets it from a right click on Files: it says who can see the thing, changes it, and stops it at once.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
const website = async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  await s.click(".fo[data-name=\"Website\"]");
  await s.waitFor(".col [data-a=\"open\"][data-name=\"Pricing page\"]");
  return s;
};
type S = Awaited<ReturnType<typeof website>>;
const share = async (s: S, name: string, at = `.col [data-a="open"][data-name="${name}"]`) => {
  await s.page.locator(at).click({ button: "right" });
  await s.page.locator(".mn7 [role=menuitem]", { hasText: "Share" }).click();
  await s.page.locator("dialog.v2-share .who").waitFor();
};
const win = (s: S) => s.page.locator("dialog.v2-share");
const who = (s: S, text: string) => win(s).locator(".who", { hasText: text }).waitFor();
const choice = (s: S, name: string) => win(s).locator(".opt", { hasText: name });
const checked = async (s: S, name: string) => (await choice(s, name).getAttribute("aria-checked")) === "true";
const said = (s: S, text: string) => s.page.locator(".ntf", { hasText: text }).waitFor();

test("it opens saying only you can see it", async () => {
  const s = await website();
  await share(s, "Pricing page");
  assert.equal(await win(s).locator("h2").textContent(), "Share Pricing page");
  await who(s, "Only you can see it now.");
  assert.equal(await checked(s, "Only you"), true);
  assert.equal(await checked(s, "Everyone in Northwind"), false);
  await s.page.keyboard.press("Escape");
  await win(s).waitFor({ state: "detached" });
  assert.deepEqual(s.errors(), []);
});

test("everyone in the company closes it and says so, and only you stops it at once", async () => {
  const s = await website();
  await share(s, "Pricing page");
  await choice(s, "Everyone in Northwind").click();
  await win(s).waitFor({ state: "detached" });
  await said(s, "Pricing page is open to everyone in Northwind.");
  await share(s, "Pricing page");
  await who(s, "Everyone in Northwind can see it.");
  assert.equal(await checked(s, "Everyone in Northwind"), true);
  await choice(s, "Only you").click();
  await said(s, "Only you can see Pricing page now.");
  await share(s, "Pricing page");
  await who(s, "Only you can see it now.");
  assert.deepEqual(s.errors(), []);
});

test("people you pick are named, and one press takes them out again", async () => {
  const s = await website();
  await share(s, "Home page copy");
  await choice(s, "People you pick").click();
  const person = win(s).locator(".pick", { hasText: "Maya Chen" });
  await person.click();
  await who(s, "You and Maya Chen can see it.");
  assert.equal(await person.getAttribute("aria-checked"), "true");
  await person.click();
  await who(s, "Only you can see it now.");
  assert.deepEqual(s.errors(), []);
});

test("a folder can be shared too, and Undo takes it back", async () => {
  const s = await website();
  await s.click(".cr button");
  await s.waitFor(".fd .pk");
  const folder = '.col .fo[data-name="Website"]';
  await share(s, "Website", folder);
  await choice(s, "Everyone in Northwind").click();
  await said(s, "Website is open to everyone in Northwind.");
  await s.page.locator(".ntf [data-a=\"undo\"]").click();
  await said(s, "Only you can see Website again.");
  await share(s, "Website", folder);
  await who(s, "Only you can see it now.");
  assert.deepEqual(s.errors(), []);
});

test("a refusal is said in the window and nothing is ticked", async () => {
  const s = await website();
  await share(s, "Home page copy");
  await s.page.evaluate(() => Object.assign(window, { __refuseShare: true }));
  await choice(s, "Everyone in Northwind").click();
  await win(s).locator("[role=alert]", { hasText: "Only the owner can share this." }).waitFor();
  assert.equal(await checked(s, "Only you"), true);
});

test("somebody who cannot change sharing is told who can see it, with nothing to tick", async () => {
  const s = await website();
  await s.page.evaluate(() => Object.assign(window, { __noShare: true }));
  await share(s, "Pricing page");
  await win(s).locator(".sub", { hasText: "Only the owner can change who sees it." }).waitFor();
  assert.equal(await win(s).locator(".opt").count(), 0);
  assert.deepEqual(s.errors(), []);
});

test("a link that could not be copied says so", async () => {
  const s = await website();
  await share(s, "Home page copy");
  await s.page.evaluate(() => {
    const no = () => Promise.reject(new Error("blocked"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: no, write: no } });
  });
  await win(s).locator("[data-s=link]").click();
  await win(s).locator(".bad", { hasText: "The link could not be copied." }).waitFor({ timeout: 3000 });
  await s.page.close();
});
