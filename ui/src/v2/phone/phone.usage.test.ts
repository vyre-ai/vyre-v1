// Usage and the pages in front of the app, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type W = typeof globalThis & { __v2: { events: Array<{ action?: Record<string, unknown>; open?: Record<string, unknown> }> } };

async function boot(view: string, start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view, start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor(view === 'usage' ? '.at-two' : '.dr');
  return s.page as unknown as Page;
}
const flat = async (p: Page, sel: string): Promise<string> => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const events = (p: Page): Promise<Array<{ action?: Record<string, unknown>; open?: Record<string, unknown> }>> => p.evaluate(() => (window as unknown as W).__v2.events);

test('Usage: deep work and supervision in minutes, one money total, where supervision went, most first', async () => {
  const p = await boot('usage');
  assert.equal(await flat(p, '.at-top .cap'), 'Usage');
  assert.deepEqual(await p.locator('.at-two b').allInnerTexts(), ['4 h 40 min', '1 h 14 min']);
  assert.equal(await flat(p, '.at-l'), '$386 spent this week. Your agents worked 412 hours this week. One minute of supervision moved about 6 hours of work.');
  assert.equal(await p.locator('.ar').count(), 8);
  assert.match(await flat(p, '.ar >> nth=0'), /^New site live on 6 January 31 min 8 min per finished task · 1 h 10 min of deep work$/);
  assert.match(await flat(p, '.ar >> nth=7'), /^Brand refresh 2 min nothing asked of you/);
  await p.locator('.ar').first().click();
  assert.deepEqual((await events(p)).flatMap((e) => (e.open ? [e.open] : [])), [{ kind: 'project', id: 'web' }]);
  await p.close();
});

test('Usage: giving time back is a press with Undo, and the heading counts what it saves', async () => {
  const p = await boot('usage');
  assert.equal(await p.locator('.gv').count(), 3);
  assert.equal(await p.locator('.at h4').last().innerText(), 'Give time back');
  await p.locator('.gv .gv-b').first().click();
  await p.waitForSelector('.gv.done');
  assert.match(await flat(p, '.gv.done'), /Mira sends follow-ups without asking, up to 40 a day\. About 4 min a week back\./);
  assert.equal(await p.locator('.at h4').last().innerText(), 'Give time back, 4 min a week so far');
  await p.locator('.gv.done .gv-b').click();
  await p.waitForFunction(() => !document.querySelector('.gv.done'));
  await p.close();
});

test('a page in front of the app: what happened in one sentence and what to do, one main button', async () => {
  const p = await boot('door');
  assert.equal(await flat(p, '.dr h1'), 'You are signed out.');
  assert.match(await flat(p, '.dr1'), /^Nothing stopped\. 21 automations are still running, and 4 things wait for you\.$/);
  assert.deepEqual(await p.locator('.dbt').allInnerTexts(), ['Sign in with Face ID', 'Continue with Google', 'Email me a link']);
  assert.equal(await p.locator('.dbt.go').count(), 1);
  await p.locator('.dbt', { hasText: 'Sign in with Face ID' }).click();
  assert.deepEqual((await events(p)).flatMap((e) => (e.action ? [e.action] : [])), [{ type: 'door', act: 'signin', id: 'out' }]);
  await p.close();
});

test('the pages lead to one another: a link by email, an expired link, an invite, a used invite; start door= opens one', async () => {
  const p = await boot('door');
  await p.locator('.dbt', { hasText: 'Email me a link' }).click();
  await p.waitForFunction(() => document.querySelector('.dr h1')?.textContent === 'Check your email.');
  await p.locator('.dbt', { hasText: 'Send a new link' }).click();
  assert.equal(await flat(p, '.dr2'), 'Sent.');
  await p.locator('.dq .w').click();
  await p.waitForFunction(() => document.querySelector('.dr h1')?.textContent === 'That link has expired.');
  await p.close();
  for (const [t, title] of [['expired', 'That link has expired.'], ['used', 'That invite was already used.'], ['asleep', 'Northwind is not answering.'], ['invite', 'Priya invited you to Northwind.']] as const) {
    const q = await boot('door', [`door=${t}`]);
    assert.equal(await flat(q, '.dr h1'), title);
    await q.close();
  }
  const a = await boot('door', ['door=asleep']);
  assert.deepEqual(await a.locator('.dbt').allInnerTexts(), ['Try again', 'Tell me by email', 'Open Personal']);
  await a.close();
});

test('Usage and the pages draw in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const view of ['usage', 'door']) {
      const p = await boot(view, [], theme, w);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${view} ${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      assert.equal(unnamed, 0);
      await p.close();
    }
  }
});
