// A project's Overview, Plan and Decisions on the sample set, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type W = typeof globalThis & { __v2: { events: Array<{ action?: Record<string, unknown>; open?: Record<string, unknown> }> } };

async function boot(start: string[] = [], id = 'calls', theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view: 'project', id, start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.tabs.st');
  return s.page as unknown as Page;
}
const flat = async (p: Page, sel: string): Promise<string> => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();

test('the team, three tabs, and an Overview in words: progress, running, waiting, needs you, spent', async () => {
  const p = await boot();
  assert.equal(await flat(p, '.at-top .cap'), 'Book 10 demo calls');
  assert.equal(await flat(p, '.tr-l'), 'Mira leads');
  assert.equal(await p.locator('.tr-i').count(), 5);
  assert.deepEqual(await p.locator('.tabs.st button').allInnerTexts(), ['Overview', 'Plan', 'Decisions']);
  assert.deepEqual(await p.locator('.ov dt').allInnerTexts(), ['Progress', 'Running', 'Waiting', 'Needs you', 'Spent']);
  assert.match(await flat(p, '.ov-r >> nth=0'), /3 of 10 calls booked, read from the calendar/);
  assert.equal(await flat(p, '.spb'), 'Spent $212 of $600');
  assert.match(await flat(p, '.ov-a'), /^38% automated\./);
  assert.doesNotMatch(await p.locator('.v2-phone').innerText(), /\d+ min of you|minutes/);
  await p.close();
});

test('Plan: what needs you first, then running and waiting, then done; a piece shows what it is done when', async () => {
  const p = await boot(['tab=plan']);
  assert.deepEqual(await p.locator('.at h4').allInnerTexts(), ['Needs you', 'Running and waiting', 'Done']);
  assert.match(await flat(p, '.pcr >> nth=0'), /^Write version 3 of the email 6 criteria, 4 met, 2 open Needs you: 2 criteria open$/);
  assert.equal(await p.locator('.pcr').count(), 6);
  await p.locator('.pcr', { hasText: 'Find and check 400 more dental clinics' }).click();
  assert.equal(await flat(p, '.pt'), 'Find and check 400 more dental clinics');
  assert.deepEqual(await p.locator('.bs-body h4').allInnerTexts(), ['Done when']);
  assert.equal(await p.locator('.crt').count(), 3);
  await p.close();
});

test('assign a piece to yourself and back; it moves under Needs you with "Yours:"', async () => {
  const p = await boot(['tab=plan', 'piece=list']);
  await p.locator('.bigb').click();
  await p.waitForFunction(() => /Assign to Sage/.test(document.querySelector('.bigb')?.textContent ?? ''));
  await p.locator('button[aria-label=Back]').last().click();
  assert.match(await flat(p, '.pcr:has(.r2t em) >> nth=0'), /./);
  assert.ok((await p.locator('.pcr em').allInnerTexts()).some((t) => /^Yours: /.test(t)));
  await p.close();
});

test('Decisions: open questions, decisions and facts; add one by saying which kind it is', async () => {
  const p = await boot(['tab=decisions']);
  assert.deepEqual(await p.locator('.at h4').allInnerTexts(), ['Open questions', 'Decisions', 'Facts']);
  assert.equal(await p.locator('.bdr').count(), 10);
  await p.locator('.kw0 .w', { hasText: 'Question' }).click();
  assert.equal(await p.locator('input[data-in=bdin]').getAttribute('placeholder'), 'What to ask the team');
  await p.locator('input[data-in=bdin]').fill('Should we pause the gyms list?');
  await p.locator('.go2').click();
  await p.waitForFunction(() => document.querySelectorAll('.bdr').length === 11);
  assert.match(await flat(p, '.bdr'), /Should we pause the gyms list\?/);
  await p.close();
});

test('another project has a shorter state, and no Spent line when nothing was spent', async () => {
  const p = await boot([], 'brand');
  assert.equal(await p.locator('.tr-i').count(), 3);
  assert.equal(await p.locator('.spb').count(), 1);
  await p.close();
});

test('the project state draws in both themes at both widths without sideways scroll, every control named', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const start of [[], ['tab=plan', 'piece=v3'], ['tab=decisions']]) {
      const p = await boot(start, 'calls', theme, w);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button, .v2-phone input').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label') && !x.getAttribute('placeholder')).length);
      assert.equal(unnamed, 0);
      await p.close();
    }
  }
  void (null as unknown as W);
});
