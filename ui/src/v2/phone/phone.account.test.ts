// The account sheet on the sample set, in a real browser through the shared harness at phone width: a sheet over Home.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[] } };

async function boot(view = 'account', start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390, id?: string): Promise<Page> {
  const s = await openSurface('phone', { view, ...(id ? { id } : {}), start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.hm');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();

test('the sheet: your name and email, Spaces with a plus, Northwind checked, three places to go', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  assert.equal(await p.locator('.hm').count(), 1, 'Home is under the sheet');
  assert.equal(await text(p, '.mei b'), 'Jordan Lee');
  assert.equal(await text(p, '.mei em'), 'jordan@northwind.example');
  assert.equal(await text(p, '.spl span'), 'Spaces');
  assert.equal(await p.locator('button[aria-label="New space"]').count(), 1);
  assert.deepEqual(await p.locator('.row2.sp b').allInnerTexts(), ['Northwind', 'Personal']);
  assert.equal(await p.locator('.row2.sp[aria-pressed=true] b').innerText(), 'Northwind');
  assert.deepEqual((await p.locator('.bs-body > .row2:not(.sp) b').allInnerTexts()).slice(0, 3), ['Team', 'AI accounts', 'Skills & Connectors']);
  await p.close();
});

test('the lower lines say what they are: Away and Feedback in words, then Settings, the look and Sign out as signs', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  assert.deepEqual(await p.locator('.bs-body > .row2:not(.sp) b').allInnerTexts(), ['Team', 'AI accounts', 'Skills & Connectors', 'Away', 'Feedback']);
  assert.deepEqual(await p.locator('.acbar button').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label'))), ['Settings', 'Light', 'Dark', 'Auto', 'Sign out']);
  const boxes = await p.locator('.acbar button').evaluateAll((n) => n.map((x) => { const r = x.getBoundingClientRect(); return { mid: Math.round(r.top + r.height / 2), h: r.height, w: r.width }; }));
  assert.ok(Math.max(...boxes.map((b) => b.mid)) - Math.min(...boxes.map((b) => b.mid)) <= 2, 'the signs are on one line');
  assert.ok(boxes.every((b) => b.h >= 44 && b.w >= 44), 'each sign is big enough to press');
  assert.equal(await p.locator('.hm-aw').count(), 0);
  await p.close();
});

test('your picture and the space name open two sheets, and each closes with one way back', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  assert.equal(await p.locator('.bs').getAttribute('aria-label'), 'Account');
  await p.locator('button[aria-label=Done]').click();
  assert.deepEqual(await opened(p), [{ kind: 'back' }]);
  await p.close();
  const q = await boot('account', [], 'light', 390, 'go');
  await q.waitForSelector('.bs');
  assert.equal(await q.locator('.bs').getAttribute('aria-label'), 'Spaces');
  assert.deepEqual(await q.locator('.row2.sp b').allInnerTexts(), ['Northwind', 'Personal']);
  assert.equal((await q.locator('.bs-body > .row2:not(.sp) b').allInnerTexts())[0], 'Team');
  await q.locator('.row2[data-to=files]').click();
  assert.deepEqual(await opened(q), [{ kind: 'files' }]);
  await q.close();
});

test('switching space moves the check; Sign out tells the shell', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  await p.locator('.row2.sp', { hasText: 'Personal' }).click();
  await p.waitForFunction(() => document.querySelector('.row2.sp[aria-pressed=true] b')?.textContent === 'Personal');
  await p.locator('button[aria-label="Sign out"]').click();
  assert.deepEqual(await actions(p), [{ type: 'space', id: 'personal' }, { type: 'signout' }]);
  await p.close();
});

test('the sheet draws in both themes at both widths without sideways scroll', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    const p = await boot('account', [], theme, w);
    await p.waitForSelector('.bs');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${theme} ${w}`);
    const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
    assert.equal(unnamed, 0);
    await p.close();
  }
});
