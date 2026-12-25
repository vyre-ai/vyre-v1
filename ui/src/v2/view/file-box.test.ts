// The file's own box: where the screen around it has none (a phone), a person can still ask for a change.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";

const open = (): Promise<Harness> => openSurface(import.meta.dirname, { view: "file", id: "pricing" });
after(() => closeBrowser());

interface Win {
  __surface: { update(p: unknown): void };
  __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } };
}
const ownBox = (h: Harness, on: boolean) => h.page.evaluate((v) => (window as unknown as Win).__surface.update({ ownBox: v }), on);
const field = (h: Harness) => h.page.locator(".vbox input");

test("a file has its own box only where the screen around it has none, and what is typed goes to the agent", async () => {
  const h = await open();
  await h.ready();
  assert.equal(await field(h).count(), 0);
  await ownBox(h, true);
  assert.equal(await field(h).getAttribute("placeholder"), "Ask or change this file");
  await field(h).fill("make it shorter");
  await field(h).press("Enter");
  await h.page.waitForFunction(() => (window as unknown as { __surface: unknown }) && document.querySelector<HTMLInputElement>(".vbox input")?.value === "");
  assert.ok((await h.acts()).some((a) => a.a === "file.say"));
  await ownBox(h, false);
  assert.equal(await field(h).count(), 0);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("words the server did not take come back to the file's own box", async () => {
  const h = await open();
  await h.ready();
  await ownBox(h, true);
  await h.page.evaluate(() => {
    (window as unknown as Win).__v2.provider.act = () => Promise.reject(Object.assign(new Error("no"), { sentence: "No AI account is set up." }));
  });
  await field(h).fill("make it shorter");
  await field(h).press("Enter");
  await h.page.waitForFunction(() => /still in the box/.test(document.querySelector(".nt")?.textContent ?? ""));
  assert.equal(await field(h).inputValue(), "make it shorter");
  await h.close();
});
