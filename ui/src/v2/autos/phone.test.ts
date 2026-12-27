// Automations on a phone: nothing around the page has a box to type in, so the page has one.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
type Win = { __v2: { surface: { update(p: unknown): void }; provider: { act(a: string, i: unknown): Promise<unknown> } } };
const boot = async () => {
  const s = await openSurface("autos", { view: "", theme: "light", now: "2026-12-17T09:00:00Z", size: { width: 390, height: 780 } });
  await s.waitFor(".rw");
  return s;
};
const ownBox = (s: Awaited<ReturnType<typeof boot>>) => s.page.evaluate(() => (window as unknown as Win).__v2.surface.update({ ownBox: true }));

test("a page with no box around it has one at its foot, and what is typed goes to the assistant", async () => {
  const s = await boot();
  assert.equal(await s.page.locator(".vbox").count(), 0);
  await ownBox(s);
  const field = s.page.locator(".vbox input");
  const at = await s.page.locator(".vbox").boundingBox();
  assert.ok(at && at.y + at.height <= 780 && at.y > 640, "the box is on the screen, at the foot");
  await field.fill("every Friday, send me the numbers");
  await field.press("Enter");
  /* sent, the person is taken to the chat where it is being drafted */
  await s.page.waitForFunction(() => (window as unknown as { __v2: { events: { open?: { kind: string } }[] } }).__v2.events.some((e) => e.open?.kind === "chat"));
  assert.equal(await field.inputValue(), "");
  assert.match(JSON.stringify(await s.calls()), /autos\.say.*every Friday, send me the numbers/);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("a redraw keeps the person in the box, with what they had typed", async () => {
  const s = await boot();
  await ownBox(s);
  await s.page.locator(".vbox input").fill("when an email arr");
  await ownBox(s);
  assert.equal(await s.page.locator(".vbox input").inputValue(), "when an email arr");
  assert.equal(await s.page.evaluate(() => document.activeElement?.closest(".vbox") !== null), true);
  await s.page.close();
});

test("words that were not sent come back to the box", async () => {
  const s = await boot();
  await ownBox(s);
  await s.page.evaluate(() => {
    (window as unknown as Win).__v2.provider.act = () => Promise.reject(new Error("no"));
  });
  await s.page.locator(".vbox input").fill("every Monday, tidy the files");
  await s.page.locator(".vbox input").press("Enter");
  await s.page.waitForFunction(() => /not sent/.test(document.querySelector("[role=alert]")?.textContent ?? ""));
  assert.equal(await s.page.locator(".vbox input").inputValue(), "every Monday, tidy the files");
  await s.page.close();
});
