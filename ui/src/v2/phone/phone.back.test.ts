import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import type { Page } from 'playwright-core';
import { closeOwn, withHome } from './tests/phone-kit.ts';
after(closeOwn);

const wait = async (): Promise<Page> => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' } }, 'thread', 'calls:v3');
  await p.evaluate(() => void (window.__net = true));
  await p.fill('[data-in="draft"]', 'Back by six');
  await p.click('.cm [data-a="send"]');
  await p.waitForFunction(() => /It sends by itself/.test(document.querySelector('.ms-m[role="status"]')?.textContent ?? ''));
  await p.evaluate(() => void (window.__net = false));
  return p;
};

test('the server is back without a browser event: the waiting message goes', async () => {
  const p = await wait();
  await p.evaluate(async () => {
    const w = window as Window & { __on: Record<string, (x: unknown) => void>; __data: { get(q: string, i?: unknown): Promise<unknown> } };
    // only the watch answer: no online, focus, visibility or page event fires
    const on = w.__on['phone.thread'];
    if (on) on(await w.__data.get('phone.thread', { id: 'calls:v3' }));
  });
  await p.waitForFunction(() => window.__acts.filter((a) => a.name === 'phone.say').length >= 2);
  assert.equal(await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.say').length), 2);
});

test('coming back to the page: the waiting message goes without a watch answer', async () => {
  const p = await wait();
  await p.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await p.waitForFunction(() => window.__acts.filter((a) => a.name === 'phone.say').length >= 2);
  assert.equal(await p.evaluate(() => window.__acts.filter((a) => a.name === 'phone.say').length), 2);
});
