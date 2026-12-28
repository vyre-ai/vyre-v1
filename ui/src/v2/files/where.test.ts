// The folder you are in is part of the address, so a reload opens it again.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);

test("opening a folder and going back tells the shell where you are, and the shell can open it again", async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  const told = async (): Promise<unknown[]> => (await s.events()).filter((e) => e.action?.["type"] === "at").map((e) => e.action!["id"]);
  await s.click(".fo[data-name=\"Website\"]");
  await s.click(".fcall");
  await s.waitFor(".fc[data-name=\"Pricing page\"]");
  const id = (await told()).at(-1) as string;
  assert.ok(id);
  await s.click(".cr [data-a=goto][data-depth=\"0\"]");
  await s.waitFor(".fd .pk");
  assert.equal((await told()).at(-1), "");
  // what the shell does after a reload
  await s.page.evaluate((v) => (window as unknown as { __v2: { surface: { update(p: unknown): void } } }).__v2.surface.update({ id: v }), id);
  await s.waitFor(".fc[data-name=\"Pricing page\"]");
  assert.equal(await s.page.locator(".cr h1").innerText(), "Website");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});
