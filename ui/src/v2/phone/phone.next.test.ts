// Two things the phone must let a person do: look at the next question without deciding this one, and open a screen at its top.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

async function boot(view: string): Promise<Page> {
  const s = await openSurface('phone', { view, start: [], theme: 'light', size: { width: 390, height: 844 } });
  await s.waitFor('.sc');
  return s.page as unknown as Page;
}

test('ask: Next question goes past one without answering it, and round to the first again', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  const first = await p.locator('.ak-q').innerText();
  await p.locator('[data-a=askskip]').click();
  assert.equal(await p.locator('.ak-cnt').innerText(), '2 of 4');
  assert.notEqual(await p.locator('.ak-q').innerText(), first);
  for (let i = 0; i < 3; i++) await p.locator('[data-a=askskip]').click();
  assert.equal(await p.locator('.ak-cnt').innerText(), '1 of 4');
  assert.equal(await p.locator('.ak-q').innerText(), first);
  assert.deepEqual(await p.evaluate(() => (window as unknown as { __v2: { events: { action?: unknown }[] } }).__v2.events.filter((e) => e.action)), []);
  await p.close();
});

test('a screen opened from a scrolled one starts at its top', async () => {
  const s = await openSurface('phone', { view: 'home', start: [], theme: 'light', size: { width: 390, height: 420 } });
  await s.waitFor('.scr');
  const p = s.page as unknown as Page;
  const down = await p.evaluate(() => { const x = document.querySelector('.scr')!; x.scrollTop = 200; return x.scrollTop; });
  assert.ok(down > 0, 'Home must be long enough to scroll');
  await p.evaluate(() => (window as unknown as { __v2: { surface: { update(n: unknown): void } } }).__v2.surface.update({ view: 'threads' }));
  await p.waitForSelector('.at, .tl3');
  assert.equal(await p.evaluate(() => document.querySelector('.scr, .at')!.scrollTop), 0);
  await p.close();
});
