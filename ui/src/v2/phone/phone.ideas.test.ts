// Home's ideas on the phone, as drawn: one idea with Start. Start puts it in the box; why and the marks come with the rest.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

test("an idea shows with Start only; Start puts it in the box; the rest bring why and the marks", async () => {
  const p = await withHome(() => {});
  const box = p.locator('textarea[data-in="draft"]');
  assert.equal(await p.locator('.ideas li').count(), 1);
  assert.equal(await p.locator('.ideas .id-m').isVisible(), false);
  const words = await p.locator('.ideas li p').innerText();
  await p.locator('.ideas .id-start').click();
  assert.equal(await box.inputValue(), words);
  await p.locator('.ideas [data-idea="all"]').click();
  assert.equal(await p.locator('.ideas .id-m').first().isVisible(), true);
  await p.close();
});
