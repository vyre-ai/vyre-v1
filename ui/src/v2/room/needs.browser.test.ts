// Typing a key in the chat, in a real browser: what is typed and the cursor stay when the card is drawn again, it never shows, and Enter saves it.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("a key being typed stays when the card is drawn again, is never in the page, and Enter saves it", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key" });
  await s.waitFor(".askc input[data-secret]");
  await s.fill(".askc input[data-secret]", "sk_live_typed");
  await s.page.evaluate(() => document.querySelector<HTMLInputElement>(".askc input[data-secret]")!.focus());
  await s.page.evaluate(() => { document.querySelector<HTMLInputElement>(".askc input[data-secret]")!.dataset["old"] = "1"; });
  await s.page.evaluate(() => document.querySelector<HTMLButtonElement>('.askc [data-key="anyone"]')!.click());
  await s.waitFor('.askc input[data-secret]:not([data-old])');
  await s.waitFor('.askc [data-key="anyone"][aria-pressed="true"]');
  const now = await s.page.evaluate(() => {
    const b = document.querySelector<HTMLInputElement>(".askc input[data-secret]")!;
    return { value: b.value, type: b.type, focus: document.activeElement === b, shown: document.documentElement.outerHTML.includes("sk_live_typed") };
  });
  assert.deepEqual(now, { value: "sk_live_typed", type: "password", focus: true, shown: false });
  await s.press(".askc input[data-secret]", "Enter");
  await s.page.waitForFunction(() => !document.querySelector(".askc"));
  assert.match(await s.text(), /Key added: Stripe/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
