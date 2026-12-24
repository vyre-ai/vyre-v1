// Skills & Connectors on the sample set, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

async function boot(start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'skills', start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.tabs');
  return s.page as unknown as Page;
}
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();
const flat = async (p: Page, sel: string): Promise<string> => (await text(p, sel)).replace(/\s+/g, ' ').trim();

test('the list: three tabs, what needs review first, then everything else', async () => {
  const p = await boot();
  assert.deepEqual(await p.locator('.tabs button').allInnerTexts(), ['All', 'Skills', 'Connectors']);
  assert.equal(await p.locator('.at-top .cap').innerText(), 'Skills & Connectors');
  assert.deepEqual(await p.locator('.at h4').allInnerTexts(), ['Needs review', 'Everything else']);
  assert.equal(await p.locator('.row2.kr').count(), 23);
  assert.equal(await p.locator('.row2.kr em').count(), 3);
  assert.match(await flat(p, '.row2.kr >> nth=0'), /^Write a follow-up email Skill, active Needs review$/);
  await p.locator('.tabs button', { hasText: 'Connectors' }).click();
  assert.equal(await p.locator('.row2.kr').count(), 11);
  assert.equal(await p.locator('.at h4').count(), 0);
  assert.match(await flat(p, '.row2.kr >> nth=0'), /^Instantly Learned by Mira, active$/);
  await p.locator('.tabs button', { hasText: /^Skills$/ }).click();
  assert.equal(await p.locator('.row2.kr').count(), 12);
  await p.close();
});

test('a connector opens as a page: description, tools with On and Off, requires, shared with, usage, versions', async () => {
  const p = await boot(['ktab=connectors']);
  await p.locator('.row2.kr', { hasText: 'Instantly' }).click();
  assert.equal(await text(p, '.pt'), 'Instantly');
  assert.equal(await text(p, '.mlive'), 'Learned by Mira. Active.');
  assert.deepEqual(await p.locator('.bs-body h4').allInnerTexts(), ['Description', 'Tools', 'Requires', 'Shared with', 'Usage', 'Version history']);
  assert.equal(await p.locator('.tlr').count(), 5);
  assert.match(await flat(p, '.tlr >> nth=3'), /^Start a campaign Sends On$/);
  assert.match(await text(p, '.bs-body'), /and 9 more\./);
  assert.match(await text(p, '.bs-body'), /Used 212 times\. Last used today\./);
  assert.equal(await p.locator('.dp em').innerText(), 'Current');
  const w = p.locator('.tlr .w').first();
  assert.equal(await w.innerText(), 'On');
  await w.click();
  await p.waitForFunction(() => document.querySelector('.tlr .w')?.textContent === 'Off');
  await p.close();
});

test('sharing and restoring change the page: Priya, then an older version', async () => {
  const p = await boot(['item=instantly']);
  assert.match(await text(p, '.bs-body'), /Shared with Demo calls only\./);
  await p.locator('.bs-body .w', { hasText: 'Priya' }).click();
  await p.waitForFunction(() => /Shared with you and Priya\./.test(document.querySelector('.bs-body')?.textContent ?? ''));
  assert.equal(await p.locator('.dp').count(), 2);
  await p.locator('.dp .w', { hasText: 'Restore' }).click();
  await p.waitForFunction(() => document.querySelectorAll('.dp').length === 1);
  assert.match(await text(p, '.dp'), /Version 1[\s\S]*Current/);
  await p.locator('button[aria-label=Back]').last().click();
  assert.equal(await p.locator('.bs').count(), 0);
  await p.close();
});

test('a suggested change waits for Allow or Deny; a draft for Save, Edit or Dismiss; an outside connector for Allow or Deny', async () => {
  const p = await boot(['item=followups']);
  assert.match(await text(p, '.rvb'), /Otto suggests a change\. Name the clinic’s city in the first line\./);
  assert.deepEqual(await p.locator('.rvb button').allInnerTexts(), ['Allow', 'Deny']);
  await p.locator('.rvb .go').click();
  await p.waitForFunction(() => !document.querySelector('.rvb'));
  await p.close();
  const d = await boot(['item=p-pause']);
  assert.deepEqual(await d.locator('.rvb button').allInnerTexts(), ['Save', 'Edit', 'Dismiss']);
  await d.close();
  const o = await boot(['item=x-cold']);
  assert.match(await text(o, '.rvb'), /From a link, so read first\./);
  assert.deepEqual(await o.locator('.rvb button').allInnerTexts(), ['Allow', 'Deny']);
  assert.equal(await o.locator('.tlr .w', { hasText: 'Off' }).count() > 0 || (await o.locator('.bs-body h4').allInnerTexts()).includes('Steps'), true);
  await o.close();
});

test('Skills & Connectors draws in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const start of [[], ['item=instantly']]) {
      const p = await boot(start, theme, w);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      assert.equal(unnamed, 0);
      await p.close();
    }
  }
});
