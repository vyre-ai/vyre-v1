// A name the Space will not take, typed for a new folder: the words stay in the field, to be changed.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
const website = async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  await s.click(".fo[data-name=\"Website\"]");
  await s.click(".fcall");
  await s.waitFor(".fc[data-name=\"Pricing page\"]");
  s.page.setDefaultTimeout(5000);
  return s;
};
type S = Awaited<ReturnType<typeof website>>;
const tile = (s: S, name: string) => s.page.locator(`.col [data-a="open"][data-name="${name}"]`);
const said = (s: S, text: string) => s.page.locator(".ntf", { hasText: text }).waitFor();

test("a name that is refused stays in the field, to be changed, and nothing is lost", async () => {
  const s = await website();
  await s.click(".fadd>summary");
  await s.page.locator("[aria-label=\"New folder\"]").click();
  const field = s.page.locator("input.rn");
  await field.waitFor();
  /* the Space says no to the next name, once */
  await s.page.evaluate(() => {
    const p = (window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } } }).__v2.provider;
    const real = p.act.bind(p);
    p.act = () => {
      p.act = real;
      return Promise.reject(new Error("That name is already in this folder."));
    };
  });
  await s.page.keyboard.type("Pricing page");
  await s.page.keyboard.press("Enter");
  await said(s, "That name is already in this folder.");
  assert.equal(await field.inputValue(), "Pricing page");
  await s.page.keyboard.press("End");
  await s.page.keyboard.type(" drafts");
  await s.page.keyboard.press("Enter");
  await tile(s, "Pricing page drafts").waitFor();
  await said(s, "Made the folder Pricing page drafts.");
  assert.equal(await tile(s, "New folder").count(), 0);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});
