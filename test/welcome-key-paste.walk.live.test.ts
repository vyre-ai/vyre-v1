// A key is refused and Vyre says to paste it again. The next paste takes the old one's place, so only the new key is sent.
// A real paste from the clipboard in a real Chromium: a stand-in page cannot show where the pasted words land.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { open, step, toKey } from "./support/welcome-walk.ts";

test("a second paste after a refused key replaces it", { timeout: 240_000 }, async (t) => {
  const w = await open(t, "personal");
  if (!w) return;
  const { page } = w;
  const sent: string[] = [];
  await page.route("**/v1/providers/add*", (r) => {
    sent.push((r.request().postDataJSON() as { apiKey?: string; input?: { apiKey?: string } }).apiKey ?? (r.request().postDataJSON() as { input?: { apiKey?: string } }).input?.apiKey ?? "");
    return r.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "provider.auth_failed", message: "no" } }) });
  });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(w.on);
  await toKey(page);
  await page.click('.lay.on [data-a="kept"]');
  await step(page, "face");
  await page.fill(".v2-welcome .lay.on .nm", "Juno");
  await page.locator(".v2-welcome .lay.on .go").click();
  await step(page, "ai");
  await page.locator('.v2-welcome [data-si="provider"][data-k="gemini"]').click();
  const box = page.locator('.v2-welcome [data-k="key"]');
  const paste = async (key: string): Promise<void> => {
    await page.evaluate((k) => navigator.clipboard.writeText(k), key);
    const before = sent.length;
    await page.keyboard.press("Control+V");
    while (sent.length === before) await page.waitForTimeout(100);
    await page.locator(".v2-welcome .si-err").waitFor();
  };
  const first = "AIza" + "a".repeat(35), second = "AIza" + "b".repeat(35);
  await box.click();
  await paste(first);
  await paste(second);
  // a person who clicks into the box first puts the caret in the old key
  await box.click();
  await paste(first);
  assert.deepEqual(sent, [first, second, first]);
});
