// With Reduce Motion on, a change of size takes effect at once, so a chat that goes to its end lands there.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeBrowser, openSurface } from '../harness/browser.ts';

after(closeBrowser);

test('Reduce Motion: a chat that makes room for a card and goes to its end is at its end', async () => {
  // the harness browser asks for Reduce Motion unless told otherwise
  const s = await openSurface('phone', { view: 'thread', id: 'calls:v3', size: { width: 390, height: 844 } });
  await s.waitFor('.at.thr');
  const p = s.page as unknown as Page;
  assert.equal(await p.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
  const seen = await p.evaluate(async () => {
    const chat = document.querySelector<HTMLElement>('.at.thr')!;
    chat.style.paddingBottom = '1200px';
    chat.scrollTop = chat.scrollHeight;
    const room = getComputedStyle(chat).paddingBottom;
    for (let n = 0; n < 2; n++) await new Promise((r) => requestAnimationFrame(r)); // two drawn frames
    return { room, left: Math.round(chat.scrollHeight - chat.clientHeight - chat.scrollTop) };
  });
  assert.deepEqual(seen, { room: '1200px', left: 0 });
  await p.close();
});
