// The account sheet on the sample set, in a real browser through the shared harness at phone width: a sheet over Home.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[] } };

async function boot(view = 'account', start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view, start, theme, size: { width, height: width === 390 ? 844 : 932 } });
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
  assert.deepEqual(await p.locator('.bs-body > .row2:not(.sp) b').allInnerTexts(), ['Team', 'AI accounts', 'Skills & Connectors']);
  await p.close();
});

test('the icon row has no labels: Customize, Settings, Away at the left, Sign out alone at the right', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  assert.deepEqual(await p.locator('.acr:not(.lk3) .mig .mi').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label'))), ['Customize', 'Settings', 'Away', 'Report a problem']);
  // light, dark and like the computer have a row of their own above it
  assert.deepEqual(await p.locator('.acr.lk3 .mi').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label'))), ['Light', 'Dark', 'Like the computer']);
  assert.deepEqual(await p.locator('.acr > .mi').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label'))), ['Sign out']);
  assert.equal(await p.locator('.mi').evaluateAll((n) => n.every((x) => !(x.textContent ?? '').trim() && x.getAttribute('title'))), true);
  const box = await p.locator('.mi').first().boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, 'a 44 point target');
  await p.close();
});

test('presses go where they say: Customize, Settings, Team, AI accounts, Skills & Connectors, New space, Done', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  await p.locator('button[aria-label=Customize]').click();
  await p.locator('button[aria-label=Settings]').click();
  await p.locator('.bs-body > .row2:not(.sp)').nth(0).click();
  await p.locator('.bs-body > .row2:not(.sp)').nth(1).click();
  await p.locator('.bs-body > .row2:not(.sp)').nth(2).click();
  await p.locator('button[aria-label="New space"]').click();
  await p.locator('button[aria-label=Done]').click();
  assert.deepEqual(await opened(p), [{ kind: 'customize' }, { kind: 'settings' }, { kind: 'settings', id: 'members' }, { kind: 'settings', id: 'ai' }, { kind: 'skills', id: 'skills' }, { kind: 'space', view: 'new' }, { kind: 'back' }]);
  await p.close();
});

test('Away: the icon is outline when here, filled when away, and Home behind it changes to the catch-up', async () => {
  const p = await boot();
  await p.waitForSelector('.bs');
  const away = p.locator('button[aria-label=Away]');
  assert.equal(await away.getAttribute('aria-pressed'), 'false');
  assert.equal(await p.locator('.cu').count(), 0);
  const outline = await away.locator('svg path').getAttribute('fill');
  await away.click();
  await p.waitForSelector('.cu');
  assert.equal(await away.getAttribute('aria-pressed'), 'true');
  assert.notEqual(await away.locator('svg path').getAttribute('fill'), outline);
  assert.equal(await text(p, '.hm-aw'), 'Away since 14:20');
  assert.deepEqual(await actions(p), [{ type: 'away', value: true }]);
  await away.click();
  await p.waitForFunction(() => !document.querySelector('.cu'));
  assert.equal(await p.locator('.hm-aw').count(), 0);
  await p.close();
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
