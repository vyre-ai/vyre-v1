// Mail and texts on the sample set, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[]; clock: { advance(n: number): void } } };

async function boot(id?: string, start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'mail', ...(id ? { id } : {}), start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.mh1');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
const flat = async (p: Page, sel: string): Promise<string> => (await text(p, sel)).replace(/\s+/g, ' ').trim();

test('mail: one sentence says what arrived, what was answered and filed, and how many need you', async () => {
  const p = await boot();
  assert.equal(await flat(p, '.mh1'), '38 arrived since yesterday. Mira answered 21, filed 13, and 4 need you.');
  assert.equal(await p.locator('.msec').first().locator('.mr2').count(), 4);
  assert.match(await flat(p, '.mr2 >> nth=3'), /Dana Kim[\s\S]*It did not send/);
  assert.equal(await p.locator('.mr2 .row2 em').count(), 1, 'amber only where it did not go');
  assert.deepEqual(await p.locator('.tabs.mt button').allInnerTexts(), ['Mail', 'Texts']);
  await p.close();
});

test('a message opens to its thread and the reply Mira drafted; Send, Undo for ten seconds, then it is gone', async () => {
  const p = await boot();
  await p.locator('.mr2 .row2').first().click();
  assert.match(await text(p, '.mth'), /section 6/);
  assert.match(await text(p, '.mdraft'), /Mira drafted a reply[\s\S]*Thirty days works for us/);
  await p.locator('.mdraft .go').click();
  await p.waitForSelector('.mr2.done');
  assert.match(await flat(p, '.mr2.done'), /^Sent to Dana Kim: Contract for 40 seats\. Undo$/);
  assert.match(await flat(p, '.mh1'), /and 3 need you\. You handled 1\./);
  await p.evaluate(() => (window as unknown as W).__v2.clock.advance(10000));
  await p.waitForFunction(() => !document.querySelector('.mr2.done .w'));
  assert.match(await flat(p, '.mr2.done'), /^Sent to Dana Kim: Contract for 40 seats\.$/);
  await p.close();
});

test('Undo takes a sent reply back; Leave it keeps one for later, with Undo', async () => {
  const p = await boot();
  await p.locator('.mr2 .row2').first().click();
  await p.locator('.mdraft .go').click();
  await p.locator('.mr2.done .w').click();
  await p.waitForFunction(() => !document.querySelector('.mr2.done'));
  assert.match(await flat(p, '.mh1'), /4 need you\./);
  await p.locator('.mr2 .row2').nth(1).click();
  await p.locator('.mdraft button', { hasText: 'Leave it' }).click();
  assert.match(await flat(p, '.mr2.done'), /^Left for later: Charged twice in December\. Undo$/);
  await p.locator('.mr2.done .w').click();
  await p.waitForFunction(() => !document.querySelector('.mr2.done'));
  await p.close();
});

test('a reply that did not send says so and offers the new address', async () => {
  const p = await boot();
  await p.locator('.mr2 .row2').nth(3).click();
  assert.match(await text(p, '.mfail'), /This did not send\. The address bounced/);
  assert.equal(await p.locator('.mfail .go').innerText(), 'Send to the new address');
  assert.equal(await p.locator('.mdraft').count(), 0);
  await p.close();
});

test('the numbers in the sentence filter; Show all 21; an answered message opens to the question and the answer', async () => {
  const p = await boot();
  assert.equal(await p.locator('.msec').nth(1).locator('.mr2').count(), 3);
  await p.locator('.mm').click();
  assert.equal(await p.locator('.msec').nth(1).locator('.mr2').count(), 21);
  await p.locator('.msec').nth(1).locator('.row2').first().click();
  assert.match(await text(p, '.msec >> nth=1 >> .mth'), /Mira said: [\s\S]*Tom Weller[\s\S]*Hi Tom, Team fits six people well/);
  await p.locator('.mnum', { hasText: '13' }).click();
  assert.equal(await p.locator('.msec').count(), 1);
  assert.match(await text(p, '.msec'), /^Filed/);
  await p.locator('button', { hasText: 'Show everything' }).click();
  assert.equal(await p.locator('.msec').count(), 3);
  await p.close();
});

test('texts: the same page, the same words, two that need you', async () => {
  const p = await boot();
  await p.locator('.tabs.mt button', { hasText: 'Texts' }).click();
  await p.waitForFunction(() => /^14 texts/.test(document.querySelector('.mh1')?.textContent ?? ''));
  assert.equal(await flat(p, '.mh1'), '14 texts since yesterday. Mira answered 9, filed 3, and 2 need you.');
  assert.equal(await p.locator('.msec').first().locator('.mr2').count(), 2);
  await p.close();
  const q = await boot('texts');
  assert.match(await flat(q, '.mh1'), /^14 texts/);
  await q.close();
});

test('mail draws in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    const p = await boot(undefined, ['open'], theme, w);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${theme} ${w}`);
    const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
    assert.equal(unnamed, 0);
    await p.close();
  }
  void events;
});
