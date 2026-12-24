// The ask, the lock screen and the Away catch-up on the sample set, in a real browser through the shared harness at phone width.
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
  await p.locator('.ak-else').click();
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

test('lock: not away, one ask as it comes with Allow, Deny and Open, and the live line', async () => {
  const p = await boot('lock');
  assert.equal(await text(p, '.lk-t'), '13:45');
  assert.match(await flat(p, '.lkg'), /Northwind: 1 needs you Urgent Send version 3 to 120 dental clinics\? Window closes 17:00\./);
  assert.deepEqual(await p.locator('.lkg .lk-bt button').allInnerTexts(), ['Allow', 'Deny', 'Open']);
  assert.match(await text(p, '.lkl'), /Live$/);
  await p.locator('[data-a=lkopen]').click();
  assert.deepEqual((await opened(p)).at(-1), { kind: 'ask', id: 'g-v3' });
  await p.locator('[data-a=lkok]').click();
  await p.waitForSelector('.lkn');
  assert.match(await p.locator('.lkn').allInnerTexts().then((t) => t.join('|')), /Allowed: Send version 3/);
  assert.equal(await p.locator('.lkg').count(), 0);
  await p.close();
});

test('lock, away: ONE grouped notification, three urgent lines, that expands to what can be decided', async () => {
  const p = await boot('lock', undefined, ['away']);
  assert.equal(await text(p, '.lk-t'), '16:40');
  assert.equal(await p.locator('.lkg').count(), 1);
  assert.equal(await p.locator('.lkg b').innerText(), 'Northwind: 3 need you');
  assert.equal(await p.locator('.lkx-t').count(), 3);
  assert.equal(await p.locator('.lkx-t .urg').count(), 3);
  assert.equal(await p.locator('.lk-bt').count(), 0);
  assert.equal(await text(p, '.lk-q'), 'Away since 14:20');
  assert.equal(await p.locator('.lkl').count(), 0);
  await p.locator('.lkgrp').click();
  const rows = p.locator('.lkx');
  assert.deepEqual(await rows.nth(0).locator('button').allInnerTexts(), ['Allow', 'Deny']);
  assert.deepEqual(await rows.nth(1).locator('button').allInnerTexts(), ['Allow', 'Deny']);
  assert.deepEqual(await rows.nth(2).locator('button').allInnerTexts(), ['Open']);
  await rows.nth(1).locator('[data-a=lkrej]').click();
  await p.waitForFunction(() => document.querySelectorAll('.lkx-t').length === 2);
  assert.match(await text(p, '.lkn'), /Denied: Renew the Stripe key/);
  assert.equal(await p.locator('.lkg b').innerText(), 'Northwind: 2 need you');
  await p.close();
});

test('home, away: the catch-up comes first: needs you (urgent first), done with Undo, changed; the check marks it read', async () => {
  const p = await boot('home', undefined, ['away']);
  await p.waitForSelector('.cu');
  assert.equal(await text(p, '.hm-aw'), 'Away since 14:20');
  assert.deepEqual(await p.locator('.cu-h b').allInnerTexts(), ['Needs you', 'Done while you were away', 'Changed']);
  assert.equal(await p.locator('.cu-r').count(), 3);
  assert.match(await flat(p, '.cu-r >> nth=0'), /^Urgent Send version 3 Demo calls, Version 3 copy\. Window closes 17:00/);
  assert.match(await flat(p, '.cu-m'), /^3 more$/);
  assert.equal(await p.locator('.cu-d').count(), 2);
  assert.equal(await p.locator('.cu-c').count(), 3);
  assert.equal(await p.evaluate(() => document.querySelector('.wgrid')!.firstElementChild!.classList.contains('cu')), true);
  await p.locator('.cu-d button').first().click();
  await p.waitForSelector('.cu-d.un');
  assert.equal(await p.locator('.cu-d.un button').innerText(), 'Undone');
  await p.locator('.cu-r').first().click();
  assert.deepEqual((await opened(p)).at(-1), { kind: 'ask', id: 'g-v3' });
  await p.locator('button[aria-label="Mark as read"]').click();
  await p.waitForFunction(() => !document.querySelector('.cu'));
  assert.equal(await p.locator('.pc').count() > 0, true);
  await p.close();
  const q = await boot('home');
  assert.equal(await q.locator('.cu, .hm-aw').count(), 0);
  await q.close();
});

test('the ask and the lock screen draw in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const [view, start] of [['ask', []], ['lock', ['away']], ['lock', []]] as const) {
      const p = await boot(view, undefined, [...start], theme, w);
      await p.waitForSelector(view === 'ask' ? '.ak-q' : '.lk-t');
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${view} ${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      assert.equal(unnamed, 0, `${view} ${theme} ${w}`);
      await p.close();
    }
  }
});

test('ask: words typed for the next question while its button still rests are kept', async () => {
  const p = await boot('ask');
  await p.waitForSelector('.ak-q');
  await p.locator('.ak-go').click();
  await p.waitForFunction(() => document.querySelector('.ak-cnt')?.textContent === '2 of 4');
  assert.equal(await p.locator('.ak-go').isDisabled(), true);
  await p.locator('.ak-else').click();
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
