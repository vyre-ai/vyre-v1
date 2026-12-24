// Running (automations) on the phone, reading the same answer as the desktop's board, in a real browser through the shared harness.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type W = typeof globalThis & { __v2: { events: Array<{ open?: Record<string, unknown> }>; provider: { calls(): Array<{ name: string }> } } };

async function boot(start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'running', start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.mh1');
  return s.page as unknown as Page;
}
const flat = async (p: Page, sel: string): Promise<string> => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();

test('one sentence, then every automation by project; it reads the desktop board query', async () => {
  const p = await boot();
  assert.equal(await flat(p, '.mh1'), '21 running. All fine.');
  assert.equal(await p.locator('.row2.rn').count(), 21);
  assert.deepEqual((await p.locator('.at h4').allInnerTexts()).slice(0, 3), ['Book 10 demo calls', 'Cost per lead under $40 on Meta', 'New site live on 6 January']);
  assert.equal(await p.evaluate(() => (window as unknown as W).__v2.provider.calls().some((c) => c.name === 'run.board')), true);
  assert.equal(await p.locator('.at-top .cap').innerText(), 'Automations');
  assert.doesNotMatch(await p.locator('.v2-phone').innerText(), /\bloops?\b/i);
  await p.close();
});

test('a row says what it does, when, and how it last went; the one that repaired itself is amber; a press opens it', async () => {
  const p = await boot();
  assert.match(await flat(p, '.row2.rn >> nth=0'), /^Writes the daily report Every day 17:00 2 more interested, 1 booked Today 17:00$/);
  assert.match(await flat(p, '.row2.rn', ), /Writes the daily report/);
  assert.equal(await p.locator('.row2.rn em').count(), 1);
  assert.match(await flat(p, '.row2.rn em'), /On budget\. Repaired at 07:04/);
  await p.locator('.row2.rn >> nth=2').click();
  assert.deepEqual(await p.evaluate(() => (window as unknown as W).__v2.events.flatMap((e) => (e.open ? [e.open] : []))), [{ kind: 'loop', id: 'rw' }]);
  await p.close();
});

test('standing trouble is said once, above the list: the limit pauses one; a stop is amber', async () => {
  const p = await boot(['limit']);
  assert.equal(await flat(p, '.mh1'), '20 running, 1 paused.');
  assert.match(await flat(p, '.ln.am'), /Your Claude Work reached its limit at 14:02/);
  assert.match(await flat(p, '.row2.rn >> nth=0'), /Writes the daily report Paused/);
  await p.close();
  const q = await boot(['broke']);
  assert.match(await flat(q, '.ln.am'), /Spend check failed twice/);
  await q.close();
  const r = await boot(['slept']);
  assert.match(await flat(r, '.ln'), /3 runs missed while this Mac slept; ran once at 08:12/);
  assert.equal(await r.locator('.ln.am').count(), 0);
  await r.close();
});

test('Running draws in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    const p = await boot([], theme, w);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${theme} ${w}`);
    const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
    assert.equal(unnamed, 0);
    await p.close();
  }
});
