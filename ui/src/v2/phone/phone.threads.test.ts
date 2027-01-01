// A project as its list of threads, and one thread, on the sample set, in a real browser through the shared harness at phone width.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

type Ev = { action?: Record<string, unknown>; open?: Record<string, unknown> };
type W = typeof globalThis & { __v2: { events: Ev[]; surface: { say?(t: string): boolean } } };

async function boot(view: string, id: string, start: string[] = [], theme: 'light' | 'dark' = 'light', width = 390): Promise<Page> {
  const s = await openSurface('phone', { view, id, start, theme, size: { width, height: width === 390 ? 844 : 932 } });
  await s.waitFor('.at');
  return s.page as unknown as Page;
}
const events = (p: Page): Promise<Ev[]> => p.evaluate(() => (window as unknown as W).__v2.events);
const opened = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.open ? [e.open] : []));
const actions = async (p: Page): Promise<Array<Record<string, unknown>>> => (await events(p)).flatMap((e) => (e.action ? [e.action] : []));
const text = (p: Page, sel: string): Promise<string> => p.locator(sel).first().innerText();

test('threads: needs you first with the amber question, then active, then Done folded with its count', async () => {
  const p = await boot('threads', 'calls');
  assert.deepEqual(await p.locator('.row2.th:not(.dn) .r2t b').allInnerTexts(), ['Version 3 copy', 'Replies and bookings', 'List of 94 new clinics', 'Day 3 follow-up']);
  assert.match(await text(p, '.row2.th >> nth=0'), /Version 3 copy\s+Waiting for your OK\s+Urgent Send version 3 to 120 dental clinics\?\s+40 min/);
  assert.match(await text(p, '.row2.th >> nth=1'), /Replies and bookings[\s\S]*Dana Kim at Tidewater Clinic asked the price/);
  assert.doesNotMatch(await text(p, '.row2.th >> nth=1'), /Urgent/);
  assert.equal(await p.locator('.row2.th em').count(), 2);
  assert.equal((await text(p, '.row2.dn')).replace(/\s+/g, ' '), 'Done 1');
  assert.equal(await p.locator('.row2.th:not(.dn)').count(), 4);
  await p.locator('.row2.dn').click();
  assert.equal(await p.locator('.row2.th:not(.dn)').count(), 5);
  assert.match(await text(p, '.row2.th >> nth=5'), /Bounce cleanup/);
  await p.close();
});

test('threads: no money and no minutes on a row', async () => {
  const p = await boot('threads', 'calls');
  assert.doesNotMatch(await text(p, '.tl3'), /\$|minutes|of you/);
  await p.close();
});

test('threads: the title is the project; a row opens its thread; plus starts a new one', async () => {
  const p = await boot('threads', 'calls');
  assert.equal(await text(p, '.at-top .cap'), 'Book 10 demo calls');
  await p.locator('.row2.th >> nth=2').click();
  assert.deepEqual((await opened(p)).at(-1), { kind: 'thread', id: 'calls:list' });
  await p.locator('button[aria-label="New thread"]').click();
  await p.waitForFunction(() => (window as unknown as W).__v2.events.some((e) => e.open?.['id'] === 'calls:new-calls'));
  await p.locator('button[aria-label=Back]').click();
  assert.deepEqual((await opened(p)).at(-1), { kind: 'back' });
  await p.close();
});

test('a project with exactly one thread that needs you opens straight into it, the list beneath', async () => {
  const p = await boot('threads', 'inv');
  assert.deepEqual(await opened(p), [{ kind: 'thread', id: 'inv:dec' }]);
  assert.ok((await p.locator('.row2.th').count()) >= 1, 'the list is drawn beneath');
  await p.close();
  const q = await boot('threads', 'calls');
  assert.deepEqual(await opened(q), []);
  await q.close();
  const l = await boot('threads', 'inv', ['list']);
  assert.deepEqual(await opened(l), []);
  await l.close();
});

test('a thread: the project small above its name, messages from one left edge, the question pinned above the composer', async () => {
  const p = await boot('thread', 'calls:v3');
  assert.match((await text(p, '.at-top .cap')).replace(/\s+/g, ' '), /^Book 10 demo calls Version 3 copy$/);
  assert.equal(await p.locator('.ms.me').count() > 0, true);
  assert.match(await text(p, '.ms:not(.me)'), /^Mira\s+10:52\s+Drafting it now/);
  assert.equal(await p.locator('.sn-l').count() > 0, true);
  const pinned = p.locator('.pinc');
  assert.match(await pinned.innerText(), /^Urgent\s+Send version 3 to 120 dental clinics\?\s+Window closes 17:00\s+\S[^\n]*\s+Details/);
  await pinned.locator('.pinc-d').click();
  assert.deepEqual((await opened(p)).at(-1), { kind: 'ask', id: 'g-v3', view: 'calls' });
  await p.close();
});

test('a thread: a settled note opens in place; a hand-over and subagents read as one line; a note can open another thread', async () => {
  const p = await boot('thread', 'calls:v3');
  const se = p.locator('.se.has').first();
  assert.equal(await se.locator('.se-b').count(), 0);
  await se.locator('.se-h').click();
  assert.equal(await p.locator('.se.on .se-b p').count() > 0, true);
  assert.equal(await p.locator('.se.on .se-h').getAttribute('aria-expanded'), 'true');
  await p.close();
  const q = await boot('thread', 'calls:replies');
  assert.equal(await q.locator('.pinc').count(), 1);
  await q.close();
  const d = await boot('thread', 'calls:list');
  assert.equal(await d.locator('.pinc').count(), 0);
  await d.close();
});

test('a thread: the composer sends to this thread', async () => {
  const p = await boot('thread', 'calls:v3');
  assert.match((await p.locator('[data-in=draft]').getAttribute('placeholder')) ?? '', /^Message the team$/);
  await p.locator('[data-in=draft]').fill('Hold it until Tuesday');
  await p.locator('[data-in=draft]').press('Enter');
  assert.deepEqual(await actions(p), [{ type: 'say', text: 'Hold it until Tuesday' }]);
  assert.equal(await p.locator('[data-in=draft]').inputValue(), '', 'the sent words leave the box');
  await p.locator('[data-in=draft]').fill('And the price list');
  await p.locator('[data-a=send]').click();
  assert.equal(await p.locator('[data-in=draft]').inputValue(), '', 'also when sent with the arrow');
  assert.equal((await p.evaluate(() => (window as unknown as W).__v2.surface.say!('Also tell Otto'))), true);
  await p.close();
});

test('threads and a thread draw in both themes at both widths without sideways scroll, and every control has a name', async () => {
  for (const [theme, w] of [['light', 390], ['dark', 390], ['light', 430], ['dark', 430]] as const) {
    for (const [view, id] of [['threads', 'calls'], ['thread', 'calls:v3']] as const) {
      const p = await boot(view, id, [], theme, w);
      assert.equal(await p.locator(`.v2.v2-phone[data-theme=${theme}]`).count(), 1);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${view} ${theme} ${w}`);
      const unnamed = await p.locator('.v2-phone button').evaluateAll((n) => n.filter((x) => !(x.textContent ?? '').trim() && !x.getAttribute('aria-label')).length);
      assert.equal(unnamed, 0);
      await p.close();
    }
  }
});

test("the box shows the face of who answers, and a press opens the names", async () => {
  const p = await boot('thread', 'calls:list');
  const face = p.locator('.cm .cm-f[data-a=tag]');
  assert.equal(await face.getAttribute('aria-label'), 'Who answers: Sage');
  await face.click();
  assert.equal(await p.locator('textarea[data-in=draft]').inputValue(), '@');
});

test("with no one agent to answer there is no face until a name is typed, and it goes again with the name", async () => {
  const p = await boot('thread', 'calls:v3');
  const face = p.locator('.cm .cm-f[data-a=tag]');
  assert.equal(await face.count(), 0);
  await p.locator('textarea[data-in=draft]').fill('@Otto can you look');
  assert.equal(await face.getAttribute('aria-label'), 'Who answers: Otto');
  await p.locator('textarea[data-in=draft]').fill('hello');
  assert.equal(await face.count(), 0);
});

test('a thread: one press on the card above the box answers that request, and the card goes', async () => {
  const p = await boot('thread', 'calls:v3');
  const card = p.locator('.pinc');
  assert.match(await card.innerText(), /more for this project/);
  await card.locator('.pca-go').click();
  await p.locator('.pinc').waitFor({ state: 'detached' });
  assert.deepEqual((await actions(p)).at(-1), { type: 'approve', id: 'g-v3', choice: 0 });
  await p.close();
});
