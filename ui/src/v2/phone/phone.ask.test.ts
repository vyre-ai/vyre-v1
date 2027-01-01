// The ask (the lock screen and the Away catch-up: phone.lock.test.ts) on the sample set, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[] } };

async function boot(view: string, id?: string, start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view, ...(id ? { id } : {}), start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.sc');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
/** After an answer the next question's buttons rest a moment on the surface's clock, which stands still until moved. */
const rested = (p: Page): Promise<unknown> =>
  p.waitForFunction(() => {
    (window as unknown as { __v2: { clock: { advance(ms: number): void } } }).__v2.clock.advance(600);
    return !document.querySelector('.ak-go:disabled');
  });
const flat = async (p: Page, sel: string): Promise<string> => (await text(p, sel)).replace(/\s+/g, ' ').trim();

test('ask: one decision, its urgency and reason, the suggested choice picked, "1 of 4"', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  assert.equal(await text(p, '.ak-cnt'), '1 of 4');
  assert.equal(await flat(p, '.ak-by'), 'Mira, Book 10 demo calls');
  assert.equal(await flat(p, '.ak-q'), 'Urgent Send version 3 to 120 dental clinics?');
  assert.equal(await text(p, '.ak-cost'), 'Window closes 17:00');
  assert.equal(await p.locator('.ck.on b').innerText(), 'Send to all 120Mira suggests');
  assert.equal(await p.locator('.ck').count(), 3);
  assert.equal(await p.locator('.ak-go').innerText(), 'Allow');
  await p.close();
});

test('ask: the email opens in place, More and Why am I seeing this open lists', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  assert.equal(await p.locator('.ak-mail').count(), 0);
  await p.locator('.ak-ev').click();
  assert.match(await text(p, '.ak-mail'), /Subject: Fewer no-shows at \{clinic\}/);
  await p.locator('button[data-f=more]').click();
  assert.equal(await p.locator('.ak-more li').count(), 4);
  await p.locator('button[data-f=how]').click();
  assert.match(await text(p, '.how'), /Mira could not settle it herself[\s\S]*Asked Otto[\s\S]*Always reaches you/);
  await p.close();
});

test('ask: pick another choice, Allow, and the next ask comes up as "2 of 4"', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  await p.locator('.ck').nth(1).click();
  assert.equal(await p.locator('.ck.on .rd ~ span b').innerText(), 'Send to 40 first');
  await p.locator('.ak-go').click();
  await p.waitForFunction(() => document.querySelector('.ak-cnt')?.textContent === '2 of 4');
  assert.deepEqual(await actions(p), [{ type: 'approve', id: 'g-v3', choice: 1 }]);
  assert.match(await text(p, '.ak-q'), /Dana Kim at Tidewater Clinic/);
  assert.equal(await p.locator('.ak-cost').count(), 0);
  assert.equal(await p.locator('.ak-go').isDisabled(), true);
  await rested(p);
  await p.close();
});

test('ask: Reply says it in words, and the ask is answered; after the last one: Nothing else needs you', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  await p.locator('[data-a="say"]').click();
  await p.locator('input[data-in=note]').fill('Send it on Tuesday instead');
  await p.locator('.ak-say .snd').click();
  await p.waitForFunction(() => document.querySelector('.ak-cnt')?.textContent === '2 of 4');
  assert.deepEqual(await actions(p), [{ type: 'say', id: 'g-v3', text: 'Send it on Tuesday instead' }]);
  await rested(p);
  for (let i = 0; i < 3; i++) {
    await p.locator('.ak-go').click();
    await rested(p);
  }
  await p.waitForSelector('.ak-done');
  assert.match(await text(p, '.ak-done'), /Nothing else needs you\./);
  await p.locator('.ak-fin').click();
  assert.deepEqual((await opened(p)).at(-1), { kind: 'back' });
  await p.close();
});

test('ask: words typed for the next question while its button still rests are kept', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  await p.locator('.ak-go').click();
  await p.waitForFunction(() => document.querySelector('.ak-cnt')?.textContent === '2 of 4');
  assert.equal(await p.locator('.ak-go').isDisabled(), true);
  await p.locator('[data-a="say"]').click();
  await p.locator('input[data-in=note]').fill('Large please');
  await rested(p);
  assert.equal(await p.locator('input[data-in=note]').inputValue(), 'Large please');
  await p.close();
});

test('an app asking to join is counted on Home and asked first, with the way to type its number', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  await p.evaluate(() => {
    const w = window as unknown as { __v2: { provider: { get(q: string, i: unknown): Promise<unknown> } }; went: string[] };
    const provider = w.__v2.provider, real = provider.get.bind(provider);
    provider.get = async (q, i) => (q === 'phone.waiting'
      ? { listening: false, asks: [{ id: 'app-joining', by: '', job: '', jobN: '', q: 'An app wants to join', evS: 'Type the number it shows you.', more: [], reach: {}, ch: [], reply: 'none', open: { kind: 'link', id: '/oauth/allow' }, done: 'Done.' }] }
      : real(q, i));
    w.went = [];
    window.open = ((u: string) => (w.went.push(u), null)) as typeof window.open;
    (window as unknown as { __v2: { clock: { advance(ms: number): void } } }).__v2.clock.advance(5000);
  });
  await p.waitForFunction(() => document.querySelector('.ak-cnt')?.textContent === '1 of 5');
  // the question being read is not swapped under the finger: the new one comes next
  assert.match(await flat(p, '.ak-q'), /Send version 3/);
  await p.locator('.ak-go').click();
  await p.waitForFunction(() => document.querySelector('.ak-cnt')?.textContent === '2 of 5');
  await rested(p);
  assert.equal(await flat(p, '.ak-q'), 'An app wants to join');
  assert.match(await text(p, '.ak'), /Type the number it shows you\./);
  assert.equal(await p.locator('.ak-go').innerText(), 'Type the number');
  await p.locator('.ak-go').click();
  assert.deepEqual(await p.evaluate(() => (window as unknown as { went: string[] }).went), ['/oauth/allow']);
  await p.close();
});

test('ask: Set aside is no answer; the ask waits on Home under one line, and Bring back returns it', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  const q = await p.locator('.ak-by').innerText();
  await p.locator('[data-a="askaside"]').click();
  await p.waitForFunction((was) => (document.querySelector('.ak-by') as HTMLElement | null)?.innerText !== was, q);
  assert.deepEqual((await actions(p)).filter((a) => a['type'] === 'approve' || a['type'] === 'reject'), []);
  await p.evaluate(() => (window as unknown as { __v2: { surface: { update(n: unknown): void } } }).__v2.surface.update({ view: 'home' }));
  const line = p.locator('[data-a="asidelist"]');
  assert.equal(await line.innerText(), 'Set aside, 1');
  assert.equal(await p.locator('[data-a="askback"]').count(), 0, 'folded until it is opened');
  assert.equal(await p.locator('.hm-lic').count(), 0, 'the count on the top line says it, not a second line');
  await line.click();
  await p.locator('[data-a="askback"]').click();
  await line.waitFor({ state: 'detached' });
  await p.close();
});

test('ask: a Bring back that fails is said on the screen, and the shelf shows what is true', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  await p.locator('[data-a="askaside"]').click();
  await p.evaluate(() => {
    const w = window as unknown as { fail: string; __v2: { provider: Record<'get' | 'act', (n: string, i: unknown) => Promise<unknown>>; surface: { update(n: unknown): void } } };
    const { provider } = w.__v2;
    for (const k of ['get', 'act'] as const) {
      const real = provider[k].bind(provider);
      provider[k] = async (n, i) => (n === w.fail ? Promise.reject(new Error('down')) : real(n, i));
    }
    w.__v2.surface.update({ view: 'home' });
  });
  const failing = (name: string) => p.evaluate((n) => void ((window as unknown as { fail: string }).fail = n), name);
  const line = p.locator('[data-a="asidelist"]');
  await line.click();
  await failing('phone.askBack');
  await p.locator('[data-a="askback"]').click();
  await p.waitForSelector('.oops');
  assert.match(await text(p, '.oops'), /Nothing was changed/);
  assert.equal(await line.innerText(), 'Set aside, 1');
  await failing('phone.asks');
  await p.locator('[data-a="askback"]').click();
  await line.waitFor({ state: 'detached' });
  assert.match(await text(p, '.oops'), /It is back in Needs you/);
  await p.close();
});
