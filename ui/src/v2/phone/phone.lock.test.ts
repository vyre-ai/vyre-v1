// The lock screen and the Away catch-up on the sample set, in a real browser through the shared harness at phone width.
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
