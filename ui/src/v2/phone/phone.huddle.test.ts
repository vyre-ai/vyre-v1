// The huddle band and the call screen on the sample set, in a real browser through the shared harness. Spoken lines arrive on the shared test clock.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[]; clock: { advance(n: number): void } } };

async function boot(view = 'huddle', start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view, id: 'calls', start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor(view === 'ring' ? '.rg' : '.hb');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const flat = async (p: Page, sel: string): Promise<string> => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
/** Move the shared clock on one spoken line (2.5 s) at a time, letting the surface answer. */
const speak = async (p: Page, lines: number): Promise<void> => {
  for (let n = 0; n < lines; n++)
    await p.evaluate(async () => {
      (window as unknown as W).__v2.clock.advance(2500);
      await new Promise((r) => setTimeout(r, 40));
    });
};

test('the band: faces of the people in the huddle, Listening, Mute and Leave; the project small above Huddle', async () => {
  const p = await boot();
  assert.equal(await p.locator('.hb-w').count(), 4);
  assert.equal(await flat(p, '.hb-c'), 'Listening.');
  assert.deepEqual(await p.locator('.hb-b').allInnerTexts(), ['Mute', 'Leave']);
  assert.equal(await flat(p, '.at-top .cap'), 'Book 10 demo calls Huddle');
  assert.equal(await p.locator('.ms').count(), 0);
  await p.close();
});

test('what is said lands in the chat, the speaker is ringed, and the band shows the latest line', async () => {
  const p = await boot();
  await speak(p, 3);
  await p.waitForFunction(() => document.querySelectorAll('.chat .ms').length === 3);
  assert.equal(await p.locator('.chat .ms.me').count(), 1);
  assert.match(await flat(p, '.chat .ms >> nth=0'), /^Mira Version 2 is tired\./);
  assert.match(await flat(p, '.hb-c'), /^You Drop the gyms\./);
  assert.equal(await p.locator('.hb-w.on').getAttribute('data-k'), 'jordan');
  await p.close();
});

test('Mute says Unmute; the agenda opens from the band; Done closes it', async () => {
  const p = await boot();
  await p.locator('.hb-b', { hasText: 'Mute' }).click();
  await p.waitForFunction(() => document.querySelector('.hb-b')?.textContent === 'Unmute');
  assert.equal(await p.locator('.hb-b.on').getAttribute('aria-pressed'), 'true');
  await p.locator('.hb-c').click();
  assert.match(await flat(p, '.bs-body'), /3 items, about 12 minutes\.[\s\S]*Send version 3 to the dental clinics only[\s\S]*Keep the date, 31 January/);
  await p.locator('button[aria-label=Done]').click();
  assert.equal(await p.locator('.bs').count(), 0);
  assert.deepEqual((await events(p)).flatMap((e) => (e.action ? [e.action] : [])), [{ type: 'mute', value: true }]);
  await p.close();
});

test('Leave writes one summary, one line for each change with Undo; Redo brings it back', async () => {
  const p = await boot();
  await speak(p, 4);
  await p.waitForFunction(() => document.querySelectorAll('.chat .ms').length === 4);
  await p.locator('.hb-b.lv').click();
  await p.waitForSelector('.hs');
  assert.equal(await p.locator('.hb').count(), 0);
  assert.match(await flat(p, '.hs-h'), /^Huddle ended\. 2 things changed\.$/);
  assert.deepEqual(await p.locator('.hs-r span').allInnerTexts(), ['Gyms are dropped.', 'Goal stays at 10 calls, 31 January.']);
  await p.locator('.hs-r button').first().click();
  await p.waitForSelector('.hs-r.off');
  assert.equal(await p.locator('.hs-r.off button').innerText(), 'Redo');
  assert.equal(await flat(p, '.hs-f'), 'Everything said is in this chat, above.');
  assert.equal((await events(p)).some((e) => e.action?.['type'] === 'leave'), true);
  await p.close();
});

test('the call screen: the project, the agenda, Decline and Answer', async () => {
  const p = await boot('ring');
  assert.equal(await flat(p, '.rg-t b'), 'Book 10 demo calls');
  assert.equal(await flat(p, '.rg-t em'), 'Huddle, 3 items, about 12 minutes.');
  assert.equal(await p.locator('.rg-f > span').count(), 4);
  assert.equal(await p.locator('.rg-a p').count(), 3);
  await p.locator('.rg-b .yes').click();
  await p.locator('.rg-b .no').click();
  const ev = await events(p);
  assert.deepEqual(ev.flatMap((e) => (e.action ? [e.action] : [])), [{ type: 'answer' }, { type: 'decline' }]);
  assert.deepEqual(ev.flatMap((e) => (e.open ? [e.open] : [])), [{ kind: 'huddle', id: 'calls', view: 'huddle' }, { kind: 'back' }]);
  await p.close();
});

test('the huddle and the call screen draw in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const view of ['huddle', 'ring']) {
      const p = await boot(view, [], theme, w);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${view} ${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      assert.equal(unnamed, 0, `${view} ${theme} ${w}`);
      await p.close();
    }
  }
});
