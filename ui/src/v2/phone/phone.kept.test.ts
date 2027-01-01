// What was saved to memory, on the phone: a mark after the reply's name, a quiet line in a shared chat, and Undo behind both.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { closeOwn, withHome } from './tests/phone-kit.ts';

after(closeOwn);
const SHOTS = process.env['VYRE_SHOTS'];
async function shoot(p: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ['light', 'dark']) {
    await p.evaluate((t) => document.querySelectorAll('html, .v2-phone').forEach((e) => e.setAttribute('data-theme', t)), theme);
    await p.screenshot({ path: `${SHOTS}/phone-${name}-${theme}.png` });
  }
}
const acts = (p: Page): Promise<string[]> => p.evaluate(() => window.__acts.map((a) => `${a.name} ${JSON.stringify(a.input)}`));

test('the mark stands after the name of the reply that saved something, opens it, and Undo takes it back', async () => {
  const p = await withHome(() => {}, {}, 'thread', 'calls:followup');
  const mark = p.locator('.ms-m .kp');
  await mark.waitFor();
  assert.equal(await mark.count(), 1);
  assert.equal(await mark.evaluate((e) => e.previousElementSibling?.textContent), 'Mira');
  await mark.click();
  assert.match(await p.locator('.kp-l').innerText(), /Follow-ups are two lines and a question\.\s*Undo/);
  assert.ok((await p.locator('.kp-l button').boundingBox())!.height >= 44);
  await shoot(p, 'memory');
  await p.locator('.kp-l button').click();
  await p.locator('.kp-l .gone').waitFor();
  assert.ok((await acts(p)).includes('room.unkeep {"id":"fact_demo"}'));
  await p.close();
});

test('a shared chat says it in one quiet line, with the words and Undo behind it', async () => {
  const p = await withHome(() => {}, {}, 'thread', 'calls:bounce');
  await p.locator('.kp-n').waitFor();
  assert.equal((await p.locator('.kp-n').innerText()).trim(), 'Saved to memory');
  await p.locator('.kp-n .nt').click();
  assert.match(await p.locator('.kp-n .kp-l').innerText(), /Bounced addresses are checked on Mondays\.\s*Undo/);
  await shoot(p, 'memory-shared');
  await p.close();
});
